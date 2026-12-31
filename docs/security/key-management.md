<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Key management policy

**How Purser makes, keeps, uses, rotates and destroys its keys and other secrets, following NIST SP 800-57's life cycle.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![The key life cycle of NIST SP 800-57 Part 1, Rev. 5](../assets/badges/life_cycle-NIST_SP_800--57_Part_1~2C_Rev._5-007f78.svg)](#key-management-policy)&nbsp;[![test/key-management-policy.test.ts fails when the code reads a secret this page does not list](../assets/badges/every_secret_the_code_reads-listed~2C_or_the_test_fails-007f78.svg)](../../test/key-management-policy.test.ts)&nbsp;[![A company's API keys: Purser stores only their SHA-256](../assets/badges/API_keys-stored_as_SHA--256_only-007f78.svg)](#roles)&nbsp;[![No agent ever sets, reads back or rotates a secret](../assets/badges/an_agent-never_sets_or_reads_a_secret-46596a.svg)](#roles)&nbsp;[![Test money only](../assets/badges/money-test_only-46596a.svg)](../../README.md#built-with)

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
- **Each person**: their passkey's private key, which Purser never gets; Purser holds the public key only.
- **Share custodians** (since 4 December): each holds one share of a split root key, and none holds two ([Splitting the root keys](#splitting-the-root-keys)); 2 of 3 by default: the CFO, a second director, an offline safe.

## Generation

- Random secrets come from a cryptographically secure generator only: `crypto.getRandomValues` (Workers, `cloud/src/crypto.ts` `randomToken`) or `openssl rand` / `node -e "crypto.randomBytes"` on the owner's computer. At least 256 bits for a symmetric key or a bearer secret.
- Asymmetric keys are made with WebCrypto or the platform's own tool: ECDSA P-256 (passkeys, made by the authenticator), Ed25519 (the platform's binding key), VAPID P-256 (web push).
- Partner credentials (Airwallex, Anthropic, Twilio, Resend, Cloudflare, ERPs) are made in the partner's own console, with the least scope the partner offers.

## Storage and distribution

- **Workers**: Worker secrets only (`npx wrangler secret put NAME -c <config>`), encrypted at rest by Cloudflare and write-only. Never in a `wrangler*.jsonc`, a `vars` entry, the repository, a log line or a chat (`cloud/wrangler.jsonc` header).
- **Runner** (since 5 December 2026, ASVS V1.6.2, V6.4.1): a secret store. At start (`npm run up`, `relay`, `autopilot`) the runner fills each secret its environment lacks from the store `PURSER_SECRET_STORE` names: the OS keychain by default (macOS Keychain, or the Linux Secret Service; `npm run secrets -- set <NAME>` stores one from stdin, `npm run secrets -- import .env` moves a file's), a secret manager's CLI (`command`, `PURSER_SECRET_COMMAND`), systemd credentials (`systemd`), or the environment a secret manager's runner or CI fills (`env`). A `.env` beside the runner that holds a secret's value is refused: the runner does not start and names what to move (`src/ops/startGate.ts`, `test/runner-start-gate.test.ts`). Key files stay under `KIT11_KEYS_DIR`, mode 0600.
- **In the database**: API keys, admin keys and enrolment secrets as SHA-256 only; partner OAuth tokens sealed with AES-256-GCM under `OAUTH_TOKEN_KEY`, bound to their company, provider and field (`cloud/src/sealed.ts`); since 30 November the webhook signing secret, alert targets and chat hooks' URLs too, under the same key, bound to their table, column, company and row (`cloud/src/sealedFields.ts`). Since the security review of 30 November each value is sealed as `v2.<key id>.<iv>.<ciphertext>` under a subkey per purpose (HKDF-SHA256 over `OAUTH_TOKEN_KEY`, info `purpose:oauth` or `purpose:fields`): tokens and fields never share an AES key, and the key id (derived, 8 characters) names which secret sealed a value without telling anything of it. Values sealed before (`v1.…`, the raw key) are still read, and sealed again by the daily job.
- **Each company's own data keys** (P04-003, since 10 December; `cloud/src/tenantDek.ts`): envelope encryption, the key encryption key (KEK) and the data encryption keys (DEK) apart. `OAUTH_TOKEN_KEY` is the KEK: its HKDF subkey `purpose:dek-wrap` only wraps data keys and seals no value. Each company has its own DEK per purpose (`oauth`: its tokens and PKCE verifiers; `fields`: its webhook secret, alert targets, chat hooks and evidence sink credential), 32 random bytes made on its first sealed value and stored only wrapped (AES-256-GCM, bound to the company, the purpose, the DEK's id and version) in `tenant_deks`, with the id of the secret that wrapped it (D1 migration `0024_tenant_deks.sql`). A value is sealed as `v4.<dek id>.<iv>.<ciphertext>` under its company's DEK, its additional data naming the company, the purpose, the DEK and the table, column and row (or provider and field): company A's value copied into company B's row finds no DEK of B to open it, and a value moved to another column does not open. A DEK is unwrapped only in memory as a non-extractable WebCrypto key, the raw bytes zeroed once imported. A missing DEK, a wrapping that does not open or a KEK no longer configured fails closed: nothing opens and nothing is sealed under another key. `v1` and `v2` values (the single key before) still open and are sealed again under the company's DEK by the daily job (read old, write new). A company with its own key in its KMS ([byok.md](byok.md)) seals under that instead (`v3`); its `v4` values move there like any other. Tested in `test/cloud-tenant-dek.test.ts` (cross-company and cross-column refusal, old data, both rotations, fail closed, every statement scoped by the company).
- A secret is handed over only through the tool that stores it (the wrangler prompt, the console's one-time display), never by e-mail or chat. gitleaks runs in CI (`.github/workflows/ci.yml`).

## Splitting the root keys

No single place should hold the whole long-term secret that Purser's signing keys are made from. Since 4 December 2026 `npm run key-split` (`src/cli/keySplit.ts`, `src/crypto/shamir.ts`) splits such a secret with **Shamir's Secret Sharing over GF(2^8)**: n shares, any k of which recover it, 2 of 3 by default. Fewer than k shares reveal nothing about the secret but its length: they are consistent with every possible value (information-theoretically, so a quantum computer changes nothing; [post-quantum.md](post-quantum.md)). It is an offline tool for backup and recovery: nothing at run time uses it, and no payment, approval or signature depends on it.

**What is split.**

- **The runner's checkpoint key** (the file `PURSER_CHECKPOINT_KEY_FILE` names: Ed25519, PKCS#8 PEM). Its 32-byte seed is the root of the runner's audit checkpoints and of the audit pack's and the compliance evidence's signed manifests, and, for a key made before 25 December 2026, the ML-DSA key of the hybrid signatures is derived from it too (HKDF-SHA-256, `src/audit/pq.ts`; a key made since has a second file of its own, `PURSER_CHECKPOINT_PQ_KEY_FILE`, to be split and kept like this one): whoever holds the seed holds both keys. The file is split as it is and comes back byte for byte, so a recovered file is used as it is.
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
- **The use of a key is counted, and told when it is unusual** (since 25 December; `cloud/src/keyUse.ts`, Purser Cloud only).
  Per company, key and hour: how often a passkey signed something that was accepted (a payment; since 26 December also a policy
  change, an agent's passport or who may prepare payments, a call-back, a card action, an owner's decision on a held bill), and how often the company's
  data keys were opened with the sealing key. `GET /v1/security/key-use` gives a signed-in owner 90 days of it. Every owner is
  told (security log, signed webhook, evidence sink outside Purser, e-mail) when a passkey signs after 90 days of
  silence, or an approval key signs more than 10 times in an hour (each other kind has its own number in the code) and more than 3 times its busiest hour of the past 30 days. More than 60 openings
  of data keys in an hour, and 5 times the busiest, is an alarm for the platform. It tells; it stops no payment. It does not see
  a key copied and used elsewhere; someone who can write the database can change the counts, but not a notice already sent;
  a passkey sign-in is not counted here, nor is what was signed before
  the counting began: a key's first counted use tells nobody. What Cloud KMS signs is
  in Google's own audit logs, which Purser does not read. Tested: `test/cloud-key-use.test.ts`.
- Every check of a secret is constant time (`cloud/src/crypto.ts` `sameString`). No secret is logged: the log and the security log drop any field named like one (`src/lib/securityEvents.ts` `cleanDetail`).

## Rotation

Each key's crypto-period is in the inventory below. Rotating:

- **Worker secret**: `wrangler secret put` the new value; the Worker picks it up on its next request. The session key's rotation ends every session (people sign in again); the sealing key is rotated with a previous key, below.
- **API key, admin key, connector token**: make the new one, switch to it, revoke the old. A key warns 14 and 3 days before it expires (`cloud/src/keyExpiry.ts`).
- **Partner credential**: make the new one at the partner, set it, then delete the old one there.
- **Relay token** (`RELAY_TOKEN`, without downtime since 11 December; `worker/src/relaySig.ts`): `wrangler secret put
  RELAY_TOKEN_NEXT` with the new value; the relay now takes a sync signed under either. Set `KIT11_RELAY_TOKEN` on the
  runner to the new value and restart it. Then `wrangler secret put RELAY_TOKEN` with the new value and
  `wrangler secret delete RELAY_TOKEN_NEXT`. The token itself never travels: each sync is signed with a key derived
  from it, and a replayed one is refused. Once the relay has taken one signed sync, it refuses the token sent as a
  bearer for good (P11-034, `worker/src/core.ts` sync, `test/relay-signed-sync.test.ts`): only a runner from before
  signing ever sent it, so a bearer after that is a stolen or replayed token. The setting is bound to the relay token
  in force and, when a sync is signed during a rotation, to `RELAY_TOKEN_NEXT` too, so promoting the next token never
  reopens the bearer (12 Dec, `test/relay-signed-sync.test.ts`). **A runner rolled back to a version from before signing is locked out** (its syncs get 401, "signed
  syncs only"): the way back is to run the current runner, or, if the old one must run, to rotate the relay token as
  above (`wrangler secret put RELAY_TOKEN` with a new value, the same value as `KIT11_RELAY_TOKEN` on the runner): the
  old runner then syncs by bearer under the new token until a runner signs once, which closes the bearer again.
- **The runner's own relay key** (since 25 December; `src/relay/runnerKey.ts`, `worker/src/core.ts` sync): replaced by
  itself. Off until the owner names a file outside the repository, in a folder that exists, as `PURSER_RELAY_KEY_FILE`.
  The runner then makes an Ed25519 key there (mode 0600) and offers it in its next sync, signed under the relay token; the
  relay pins the public half. From then on each sync needs this key's signature and nothing of the token (since 26
  December), so **a stolen relay token alone syncs nothing**, and `KIT11_RELAY_TOKEN` may go from the runner's computer:
  it was needed once, to introduce the key. Without it the runner prints no viewer link and opens no enrolment. Every 7 days (`PURSER_RELAY_ROTATE_DAYS`, 1 to 90) the runner writes a new key to the file and
  the key in use signs the sync that offers it. The old one is deleted once the relay says it holds the new one; when that
  answer is lost, the runner is refused once and goes on with the new key. The relay logs each change (`key.created`, with
  what introduced it). A pin follows a planned change of the token (`RELAY_TOKEN_NEXT`). **The way back** when the
  file is lost, an old copy of it was put back, or a runner without the setting must sync: a `RELAY_TOKEN` the relay never
  had (`wrangler secret put RELAY_TOKEN`, the same value as `KIT11_RELAY_TOKEN` on the runner) lifts the pin, and the next
  key a runner offers under it is taken. One file is for one relay, and one runner at a time. The relay token still opens
  what else it opened (the viewer keys come from it), so it keeps its own crypto-period. Tested:
  `test/relay-runner-key.test.ts`.
- **The runner's key to Purser Cloud** (since 26 December; `src/cloudsync/keyRenewal.ts`, `cloud/src/keyRenewal.ts`): renews
  itself. On when the owner names a file outside the repository as `PURSER_CLOUD_KEY_FILE` and the runner has its own key
  pinned to the API key (`PURSER_CLOUD_CHANNEL_SEED`, `POST /v1/keys/{id}/pq-channel`). `PURSER_CLOUD_KEY` is read once,
  kept in the file (mode 0600), and may then go from the environment. After 60 of its 90 days the runner makes the next
  secret, writes it down and offers its SHA-256, signed by its own key; the first request with the next one takes the
  place of the present one, and the key lives 90 days more. A lost answer locks nobody out: until that first request
  both open, afterwards the old one opens nothing. Only a key with the sync scope (and at most read) renews itself; a
  revoked or expired one does not. **The way back** when the file is lost: revoke the key, make a new one, set
  `PURSER_CLOUD_KEY` once and pin the runner's key again. Tested: `test/cloud-key-renewal.test.ts`.
- **Sealing key** (`OAUTH_TOKEN_KEY`, rotatable since 30 November; it is already set on both deployments; without a copy of its value it changes another way: [Changing the sealing key without its old value](#changing-the-sealing-key-without-its-old-value)): never only replaced, or what it sealed no longer opens (each such value is then a `sealed.unopenable` security event of its company and an error line `sealed_value_unopenable`, and is not used; it is never skipped silently). Make a new key (`openssl rand -base64 32`); set the old value as `OAUTH_TOKEN_KEY_PREVIOUS` (it only opens, never seals) and the new one as `OAUTH_TOKEN_KEY`; the daily job seals every value (tokens, webhook secrets, alert targets, chat hooks) again under the new key and logs `sealed_values_resealed` with `left` and `unopenable`; when both are 0, delete `OAUTH_TOKEN_KEY_PREVIOUS`. Since 10 December the key is the KEK of the companies' data keys: the daily job wraps each DEK again under the new key (`rewrapped`; no value is sealed again) and seals again only what is still under the single key before (`v1`, `v2`); `left` counts both DEKs and values still under the previous key.
- **Pilot seal key** (`PILOT_SEAL_KEY`, site Worker kit11, since 21 December; `worker/src/pilotSeal.ts`): seals the pilot
  desk's requests at rest while it is set (sample invoices and optional fields; since 22 December also the name and the
  e-mail address, `pilot_who`, and a sample invoice's file name, on the file's own row); unset or shorter than 32 characters, nothing is
  sealed or rewritten and /inbox shows "PILOT_SEAL_KEY is not set". Once it is set and the hourly job has run, a kit11 from
  before 22 December shows pilot requests with an empty name and address and finds none by address; nothing is lost, so do
  not delete them, go forward again. It also seals the Growth desk's four tables with a
  company or a person in them (`growth_leads`, `growth_drafts`, `growth_sent` and `growth_blocked`, the do-not-contact
  list; `worker/src/growthDesk.ts`); without a usable key that desk stores none of it and answers 409
  `seal_key_missing`; the same holds for the owner's records of companies (`crm_companies`, `crm_people`, `crm_events`,
  `crm_files`; `worker/src/crmDesk.ts`). The keyed fingerprints an address and a search word are found by are made from it
  too, and are made again after a rotation. The key is never derived from `RELAY_TOKEN`, so rotating
  the relay token touches no pilot data. Never only replace it, or what it sealed is refused (`pilot_seal_refused`;
  the invoice download answers 500 `key_missing`, a field reads "unreadable: sealed with an earlier PILOT_SEAL_KEY"),
  though nothing is overwritten and it opens again once the old key is set back. /inbox then says how many stored values
  need an earlier key (`sealing.under_missing_key`: neither the key nor the previous one opens them; there only above 0).
  A value that was changed answers 500 `integrity` instead. To rotate: make a new key (`openssl rand -base64 32`); `wrangler secret put
  PILOT_SEAL_KEY_PREVIOUS` with the old value and `wrangler secret put PILOT_SEAL_KEY` with the new one; the hourly job
  re-seals ten files, ten field rows, ten requests and ten rows of each Growth and company table a run under the new key, each opened again and
  compared before the old value is replaced (`pilot_seal_sweep_failed` names a row it left, by reference and column;
  `growth_seal_sweep_failed` and `crm_seal_sweep_failed` by its table only); the desk gives one answer,
  on Today under *How this desk is set up* and as `sealing.previous_key` of `GET /api/pilot-requests`: "Not yet: N rows still
  need it", or "The old key may go" once every count in `sealing.under_previous_key` is 0: `files`, `fields`, `who`, `growth`
  and `records`, and there is no `under_missing_key`. Only then `wrangler secret delete PILOT_SEAL_KEY_PREVIOUS`, and keep the old value offline for 30 days more:
  Cloudflare can restore the store to a moment in the past 30 days, and a copy from before the rotation opens only with it. Deleted earlier, a do-not-contact
  line that no longer opens stops the Growth desk from writing to anyone, until the old key is set back. Tested with
  made-up keys (`test/pilot-seal.test.ts`, `test/growth-desk.test.ts`, `test/company-crm.test.ts`).
- **A company's data key** (since 10 December; `cloud/src/tenantDek.ts` `rotateTenantDek`): the active DEK is retired and the next version, a new random key, seals from then on; the retired one still opens what it sealed. The daily job seals those values again under the active DEK, rotates any DEK older than a year (`DEK_MAX_AGE_DAYS`, `rotated`) and deletes a retired DEK a day after its retirement once no stored value names it (`destroyed`): what it sealed is gone with it. No route rotates one on demand yet: the platform calls `rotateTenantDek` (a suspected leak of one company's data key). Step by step in `docs/runbook.md` ("A leaked key, session or admin token"). Tested with made-up keys (`test/cloud-seal-rotation.test.ts`); not yet exercised on a deployment.
- **A company's audit checkpoint key** (since 25 December; `cloud/src/engine/checkpoints.ts`): changes by itself each year. When the key in use has signed for 335 days, the next start of the company's engine (the scheduled job starts each one) signs a checkpoint with it that hands the chain to the company's next key, derived from the same secret. The security log says so (`key.created`, `audit_checkpoint_key`), and `GET /v1/audit/checkpoint-keys` lists both. A verifier that pinned the first key follows the chain. A chain that does not verify is never handed over, and payments stay refused. It limits what one key signs; it does not help against a stolen secret, from which every such key derives: that is the next point. Tested: `test/cloud-checkpoint-yearly.test.ts`.
- **Audit checkpoint secret** (`PURSER_CLOUD_CHECKPOINT_KEY`, since 30 November): never only replaced, or every company's engine refuses payments, loosening policy changes and key enrolments (`audit_checkpoint_mismatch`: its checkpoints are signed by the old key). Set the old value as `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` and the new one as `PURSER_CLOUD_CHECKPOINT_KEY` together; at each company engine's next start the old key signs a checkpoint that hands the company's chain to the new key (`cloud/src/engine/checkpoints.ts`), and `GET /v1/engine` shows the new `audit_checkpoints.key_id`. Delete `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` once every company's engine has started since **and** one daily run has logged `security_checkpoints` since the rotation (each company's newest security-event checkpoint is then under the new key; deleted earlier, a company whose newest is under the old key reads `not_own_key`, its chain stops and a false tamper alarm is raised); a company not started by then is refused until it is, with the previous secret set again.
- **The runner's checkpoint key** (`PURSER_CHECKPOINT_KEY_FILE`, `PURSER_CHECKPOINT_PQ_KEY_FILE`): changes by itself after 335 days (since 26 December; `src/audit/checkpointRotation.ts`). The runner writes the next pair beside the two files as `.next`, the present key signs the hand-over, and the new files take the place of the old ones. A crash in between is finished at the next start, and the chain stays one. **Copy both files again** to where their copies are kept: a copy of the old pair signs nothing more. A key given in the environment instead of a file is changed by hand. Tested: `test/checkpoint-key-yearly.test.ts`.
- **The ML-DSA half's own checkpoint secret** (`PURSER_CLOUD_CHECKPOINT_PQ_KEY`, optional since 26 December): another 32 random bytes than `PURSER_CLOUD_CHECKPOINT_KEY`, kept in another place. Once set, each company's chain hands itself over at its engine's next start and needs it from then on: taken away, the engine refuses payments until it is back. The key log, the approval log, the exports and the checkpoints over the security events (since 26 December) move in the same way: the logs at the engine's next start, the security checkpoints at the next daily run. To change it, set the old value as `PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS` beside the new one, and delete it once every company's engine has started since.

### How each service secret changes

Every secret of the Workers, and what its change costs. **both count**: the old and the new one are taken side by side, so
nothing is missed. **new beside old**: the service that gave it takes two at once, so the new one is set first and the old
one ended after. **at once**: there is one value; what stops at that moment is said. After a leak each can be changed the
same hour. `test/key-management-policy.test.ts` fails for a secret of the Workers that is not here.

A company's own signed webhook changes the same way: `POST /v1/webhook/secret` gives a new secret, each event carries both
signatures for seven days, and `end_old_now` ends the old one at once (`cloud/src/monitor.ts`, `test/secret-overlap.test.ts`).

| Secret | Way | How |
|---|---|---|
| `SESSION_SECRET` | both count | the old value as `SESSION_SECRET_PREVIOUS`, for 8 hours |
| `ADMIN_KEYS` | new beside old | a second key of the same admin is added to the list; the old one is taken out once the new one works |
| `LOG_SINK_TOKEN` | new beside old | a second token at the sink, set here, then the first one ended there |
| `OAUTH_TOKEN_KEY` | both count | `OAUTH_TOKEN_KEY_PREVIOUS`, or `OAUTH_TOKEN_KEY_NEXT` without the old value |
| `PURSER_DEK_PQ_KEY` | both count | `PURSER_DEK_PQ_KEY_PREVIOUS`, or `PURSER_DEK_PQ_KEY_NEXT` without the old value |
| `PURSER_SETTINGS_AWS_ACCESS_KEY_ID` | new beside old | a second access key of the same principal at AWS, both its halves set in one version of the Worker, then the first one deleted there |
| `PURSER_SETTINGS_AWS_SECRET_ACCESS_KEY` | new beside old | with `PURSER_SETTINGS_AWS_ACCESS_KEY_ID`, in the same version |
| `PILOT_SHARE_KEY` | at once | every report link shared before stops; the report can be shared again |
| `AIRWALLEX_OAUTH_CLIENT_SECRET` | new beside old | a second secret at the partner where it gives one; else set here right after it is made there: a sign-in or a token renewal in between fails and is tried again |
| `MONEYBIRD_OAUTH_CLIENT_SECRET` | new beside old | as `AIRWALLEX_OAUTH_CLIENT_SECRET` |
| `XERO_OAUTH_CLIENT_SECRET` | new beside old | a second secret at Xero, set here, then the first one deleted there |
| `QUICKBOOKS_OAUTH_CLIENT_SECRET` | new beside old | as `AIRWALLEX_OAUTH_CLIENT_SECRET` |
| `EXACT_OAUTH_CLIENT_SECRET` | new beside old | as `AIRWALLEX_OAUTH_CLIENT_SECRET` |
| `AIRWALLEX_PARTNER_WEBHOOK_SECRET` | both count | the new value as `AIRWALLEX_PARTNER_WEBHOOK_SECRET_NEXT`, the change at Airwallex, then the new value under this name and the other one deleted |
| `RESEND_API_KEY` | new beside old | a second key at Resend, set here, then the first one deleted there |
| `TWILIO_AUTH_TOKEN` | new beside old | Twilio's secondary token, set here, then promoted there |
| `KIT11_ANTHROPIC_API_KEY` | new beside old | a second key at Anthropic, set here, then the first one deleted there |
| `AWS_BEARER_TOKEN_BEDROCK` | new beside old | a second key at AWS, set here, then the first one deleted there |
| `TRY_BOTCHECK_SECRET` | at once | a visitor who is answering a check at that moment answers one more |
| `TURNSTILE_SECRET` | both count | Cloudflare takes the old one for two hours after a rotation there |
| `OIDC_GOOGLE_CLIENT_SECRET` | new beside old | a second secret at Google, set here, then the first one ended there |
| `OIDC_MICROSOFT_CLIENT_SECRET` | new beside old | a second secret at Microsoft, set here, then the first one deleted there |
| `OIDC_MICROSOFT_CERT_KEY` | new beside old | a second certificate at Microsoft, key and thumbprint set here, then the first one removed there |
| `OIDC_GITHUB_CLIENT_SECRET` | new beside old | a second secret at GitHub, set here, then the first one deleted there |
| `OIDC_APPLE_PRIVATE_KEY` | new beside old | a second key at Apple, key and id set here, then the first one revoked there |
| `PASS_KEY_PEM` | new beside old | a second certificate at Apple; passes made before stay good until their own end |
| `PURSER_CLOUD_CHECKPOINT_KEY` | both count | the old value as `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS`: each company's old key signs its chain over to the new one |
| `PURSER_CLOUD_CHECKPOINT_PQ_KEY` | both count | the old value as `PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS`: each company's chain hands itself over |
| `PURSER_CLOUD_CARD_KEY` | at once | the agent card is signed anew; a reader fetches the published key with it |
| `PURSER_GCP_KMS_CREDENTIALS` | new beside old | a second key of the service account, set here, then the first one deleted there |
| `RELAY_TOKEN` | both count | the new value as `RELAY_TOKEN_NEXT` |
| `UPTIME_EMAIL_WEBHOOK_TOKEN` | new beside old | a second token at the service, set here and at GitHub, then the first one ended |
| `UPTIME_NTFY_TOKEN` | new beside old | a second token at ntfy, set here and at GitHub, then the first one ended |
| `PILOT_NTFY_TOKEN` | new beside old | a second token at ntfy, set here, then the first one ended |
| `MAIL_ROUTE_TOKEN` | new beside old | a second token at Cloudflare, set here, then the first one deleted there |
| `OPERATOR_NTFY_TOKEN` | new beside old | a second token at ntfy, set here, then the first one ended |
| `PURSER_DECOY_KEY` | at once | the same new value on every host; the decoys' pages and addresses are others from then on |
| `PILOT_SEAL_KEY` | both count | the old value as `PILOT_SEAL_KEY_PREVIOUS`, until the desk says it may go |
| `GITHUB_READ_TOKEN` | new beside old | a second token at GitHub, set here, then the first one deleted there |
| `PILOT_TICKET_KEY` | at once | the same new value on both Workers; a visitor who signed in minutes before signs in once more |
| `PILOT_INBOX_KEY` | at once | the owner types the new key; open sessions of the old one end |
| `PILOT_TELEGRAM_BOT_TOKEN` | at once | the bot's new token, set here at once: a notice in between is missed, the request itself is stored |
| `OAUTH_GITHUB_CLIENT_SECRET` | new beside old | a second secret at GitHub, set here, then the first one deleted there |
| `OAUTH_GOOGLE_CLIENT_SECRET` | new beside old | a second secret at Google, set here, then the first one ended there |
| `OAUTH_MICROSOFT_CLIENT_SECRET` | new beside old | a second secret at Microsoft, set here, then the first one deleted there |
| `AIRWALLEX_API_KEY` | new beside old | a second key at Airwallex, set here and on the runner, then the first one deleted there |
| `AIRWALLEX_PAYOUT_API_KEY` | new beside old | a second key at Airwallex, set here, then the first one deleted there |
| `AWX_ACT_API_KEY` | new beside old | a second key at Airwallex, set at the bank gateway, then the first one deleted there |
| `AIRWALLEX_WEBHOOK_SECRET` | both count | `npm run cards -- webhook --replace`, a day later `--finish`: a new subscription, both secrets counting in between |
| `AIRWALLEX_REMOTE_AUTH_SECRET` | both count | the new value as `AIRWALLEX_REMOTE_AUTH_SECRET_NEXT` and as a second line in the runner's file, the change at Airwallex, then the new one alone |
| `ANTHROPIC_API_KEY` | new beside old | a second key at Anthropic, set here, then the first one deleted there |
| `WEB_BOT_AUTH_KEY` | both count | the new key as `WEB_BOT_AUTH_KEY_NEXT`, published beside the present one first |
| `VAPID_PRIVATE_KEY` | at once | every phone that asked for notices turns them on once more; an approval never depends on one |

### The company's files

Since 22 December 2026 every file Purser Cloud keeps for a company is encrypted at rest under a key of that company:
documents, received mail, the archive and staged exports (`cloud/src/sealedFiles.ts`), and the documents its engine keeps
in its Durable Object (`cloud/src/engine/fileKey.ts`). What is and is not covered, table by table:
[data-inventory.md](../privacy/data-inventory.md#a-companys-data-at-rest-in-purser-cloud-what-purser-encrypts).

- **The keys.** Each file has a random AES-256 key of its own. It is stored only wrapped, in the file's row
  (`sealed_files`), under the company's `documents` data key (`v4`, wrapped by `OAUTH_TOKEN_KEY`, hybrid with
  `PURSER_DEK_PQ_KEY`) or under the company's own KMS key (`v3`, [byok.md](byok.md)). The file format itself has no
  algorithm of its own to choose: it opens only through a `v4` or `v3` value, so refusing one of those refuses the files
  under it.
- **The file.** Segments of 1 MiB, AES-256-GCM, a random nonce per object, bound to the company, the object's key, the
  purpose, the file's id, its length and the segment's place. Copied to another company or another key, cut short,
  reordered or changed by a byte, it does not open. After opening, its SHA-256 is compared with the one sealed beside its
  key and the one in its name.
- **Rotation.** Of `OAUTH_TOKEN_KEY`: the data keys are wrapped again, no file changes. Of a company's `documents` data key
  (yearly, or on demand), or its move to its own KMS key: the daily job wraps each file's key again (200 a day per run), no file is
  rewritten, and the retired data key is deleted only when no file names it.
- **Files from before** are read as they are, and the daily job encrypts them, 15 files or 32 MB a day, shared among the
  companies that have some: the encrypted copy is written beside the plain one, read back, opened and compared, and takes
  its place in one step, only if the plain one is still the file that was read. A file that cannot be read now is left as it
  is. One run at a time works on a company. An engine encrypts its own as it is used, three a minute at most.
- **Failing closed.** A file that does not open is not shown and no new payment is made from it: the request answers 409
  (`file_unopenable`), the company gets the security event `sealed.unopenable`, and Settings, Security says so. A received
  e-mail waits, and is taken again the next day. The document is read when a payment's terms are made, not again when they
  are signed: terms made before it stopped opening stand, and the executor pays exactly what the CFO signed
  (`test/cloud-engine-sealed-docs.test.ts`).
- **The key away.** Where only the key is missing (the secret unset or another one, or the company's KMS key refusing Purser),
  files do not open and new ones are refused (`file_key_unavailable`, event `sealed.key_missing`, once a day), and Security says
  that the key is not available, not that a file is damaged. While the cloud's database does not answer, an engine goes on with
  a key it fetched under the company's own KMS key for five minutes at most.
- **The wrong key.** See [The sealing key: set, and left alone](#the-sealing-key-set-and-left-alone).
- **No downgrade.** A plain file is refused (`file_downgrade`, event `sealed.downgrade_refused`) where the file's row says it was
  encrypted; for a company marked by the daily job, on the second day it finds nothing plain (only the job marks, so an old
  Worker still running during a deploy loses nothing); and for every company with `PURSER_PLAIN_FILES_REFUSED` set to `1`,
  the anchor outside the database. The owner sets that once every company's `file_seal_state` row has `plain_refused_at` set
  and `engine_plain_left` 0.
- **Without `OAUTH_TOKEN_KEY`**, production (`DEPLOYMENT` is `production`) stores no new file: an upload answers 409 and
  names the secret, an e-mail is not accepted (nothing of it is stored or counted; sent again, it is taken once:
  `test/cloud-sealed-files-portal.test.ts`). Whether its sender's server tries again by itself is **to verify**
  ([runbook.md](../runbook.md)); ask senders to send again what is missing. It is set on both deployments. A
  deployment that is not production (the public demo, made-up data) would store files plain as before without it, and its
  Security page would say so.
- **Deletion.** The purge (and the demo's sweep) deletes the company's `documents` data keys, every file's wrapped key and
  its engine's first, then the files: a copy that is left anywhere does not open. A company that revokes its own KMS key does the
  same by itself.
- **Restoring the database.** `tenant_deks`, `sealed_files` and `engine_file_keys` hold the only keys to the files. D1
  restored to a moment before a file was stored has no key for it; restored to before a company's engine first encrypted, its
  engine refuses its own documents until the row of `engine_file_keys` is put back. So those three tables do not go back:
  `npm run cloud:time-travel -- restore` copies them to `--keys-file` first (it restores no production database without that
  copy) and puts them back after, the rows of now winning ([backup-and-restore.md](../ops/backup-and-restore.md)). The
  copy holds wrapped keys only: they open nothing without the Worker's secrets. Not yet run on the account.
- **What it is not.** The Worker opens the files to do its work, so this is not end-to-end encryption; and it does not
  protect against someone who holds both the store and the Worker's secrets.
- **Open risk: a planted KMS key.** Someone who can write the cloud's database could plant a `tenant_keys` row for a company
  that names a KMS key of their own: new files' keys would then be wrapped under it (`v3`), and existing ones moved to it by
  the daily job. They would hold a second way to those files' keys, and could take the company's files away by
  switching their key off. What limits it today: the setting is written by the code only for an owner after a fresh passkey assertion, with a security event, so a row
  without that event is a sign of it. It does not stop someone who can write the database: their key's policy can name
  Purser as a customer's does, and they can write the event too. Not built: that setting signed by the owner's passkey and checked before use, or the
  allowed KMS accounts anchored outside the database.

### A company's papers

Since 24 December 2026 the KYB form a company fills in and its owners' names (`headless_kyb`) and the exact terms of an ask
(`headless_asks`), with their SHA-256, are AES-256-GCM under the company's `fields` data key, or its own KMS key, bound to company, table, column and
row (`cloud/src/sealedContent.ts`; which columns: `cloud/src/sealedContentColumns.ts`). They are the company's data, not secrets
of Purser, so both exports hold them readable; one that does not open is named and counted there, and never filed or shown.

- **The daily job** (`resealAll`) encrypts what was stored before, 200 rows at a time and at most 2,000 values a run, and
  moves them to a key wrapped again or to the company's own key.
- **A company under its own KMS key**: its papers move once. The move is marked as over (`paper_seal_state`) by the first
  daily run, at least an hour after the key was set, that finds no paper to move and none that waits for a key: a request
  that sealed a paper just before the key was set may store it just after. A paper that stands readable or under Purser's
  key after the mark was put there behind Purser's back: it stays refused, no job encrypts it, and
  `sealed.downgrade_refused` says so. Until the mark, usually one or two days, such a paper is still taken for one that waits,
  and is moved. The mark is never taken back, so an error of the database, or a sealing key that is away or unusable, never leads to it.
- **While a key is only away** (the company's own refuses Purser; `OAUTH_TOKEN_KEY` or `PURSER_DEK_PQ_KEY` is unset or
  is no key) an ask is refused in words, over the API, MCP, a chat or a mail, and nothing is stored; an export is
  refused (409) and never ready with papers missing (`GET /v1/export?incomplete=accept` gives what opens now). The
  stop of the agents works without the key: it is asked as a fixed sentence (`cloud/src/headless/stopAsk.ts`), and
  filed for the CFO's passkey. One asked before is filed as the stop of all agents; where it named one agent, the ask
  and the auditor's view say so (`filed_as`).
- **Purser's identity check** (`pilot_kyb`) is under a data key of Purser's own (`OWN_KEYS_ID` in `tenant_deks`): it must open for
  seven years, longer than the keys of a company that left.
- **What an owner sees of all this**: Settings, "What is encrypted" (`cloud/src/encryptedView.ts`): counted from the database when
  asked, with what waits, what does not open and what stays readable.

### A company's accounts

A SHA-256 of an IBAN is a fingerprint, not encryption: beside the last four digits, which stand next to it, a Belgian IBAN comes
back in seconds (`test/account-mark.test.ts` does it). Since 24 December the code can keep, per company, a keyed fingerprint in
its place: `k1.<key id>.<HMAC-SHA-256>` under a key derived from the company's engine file key (`accountKeyOf`,
`cloud/src/accountKey.ts`). It is **off** until `PURSER_SEAL_ACCOUNTS` is `on`.
The cloud's database takes no plain SHA-256 of an account from a push or an import, on or off: a company without marks has a token
there, `t1.<key id>.<HMAC-SHA-256>` under a random key of its own ledger that is sent nowhere (`src/ap/accountToken.ts`), or, where no
engine answers, a note that only the last four are known. A mark beside a token is "not compared", never the same account; the
company's next import of its list puts marks in their place.

- **What changes when it is on.** The next time a company's engine opens, its whole ledger is converted in one transaction
  (`src/db/accountConvert.ts`): every fingerprint of an account becomes a mark, those an e-mail wrote included, and full IBANs, readings, corrections, bank files and
  the agents' messages are encrypted (`src/db/sealedColumns.ts`; a new agent message already before that, `sealWords`). A failure leaves the ledger as it was, working, and logs
  `ledger_accounts_not_marked`. The daily job moves the cloud's own supplier list and readings, 500 rows a run, and logs `accounts_marked`.
- **What does not.** What people sign: a bank file's terms and a call-back's statement name the account by its plain SHA-256 as
  before, and the bank's own checks see the IBAN itself.
- **A value that does not open holds.** Without the key, or with another one, no question about an account is answered: a payment is
  not proposed, planned or executed, and it is never read as "no such account". One invoice whose reading does not open holds
  that invoice; the others go on. The emergency stop needs no key.
- **A lost key ends that company's payments.** Its marks cannot be made again under a new key, so until the lost key is back
  nothing is paid from that ledger. Before setting it on: the offline copy of `OAUTH_TOKEN_KEY` exists and has been read back
  ([The sealing key: set, and left alone](#the-sealing-key-set-and-left-alone)), and a restore drill has put `engine_file_keys` back.
  When it was lost for good, the engine's own ledger still pays nothing; the cloud's supplier list can be taken into use again
  ([When the file key was replaced](#when-the-file-key-was-replaced)).
- **There is no way back.** Setting it off converts no further company; one converted stays so, and a version of the code from before
  cannot read its ledger.
- **What stays readable, also with it on**: the terms of a new or changed supplier (`proposals.terms_json` holds the full IBAN the
  CFO signs) and the plain SHA-256 in a bank file's terms; what a call-back's signed statement is a hash of; audit rows written before,
  which a hash chain keeps as they are; the company's own IBAN in its settings; a bank statement's remittance text; a document's
  mail details; the stand-in bank's state in a test company; and everything in a company's own runner, which has no such key, with what
  it pushes. A database page that held a plain value is freed, not overwritten, and the platform's 30 days of history still hold it.
- **A value that is no fingerprint** (neither a SHA-256, a mark nor a token) is left as it is and counted (`accounts_malformed` in the
  log); it equals no account, and the company's other rows go on.

#### When the file key was replaced

After the operator has declared the sealing key lost, a company's engine makes a new file key (`engine_file_key_replaced_after_loss`
in the log). The cloud's database still names the old one for its accounts (`account_mark_state.kid`), so from then on every import of
a supplier list is refused and the daily job logs `accounts_mark_waits`, each day, until a person does this. Nothing does it by itself.

1. Look for `engine_file_key_replaced_after_loss` with this company in the log. Without it the key is only away: put it back, and the
   list opens as it was; none of this is needed.
2. With the new key in place, take the marks of the old one out of the cloud's database (`npx wrangler d1 execute purser-cloud
   --remote -c cloud/wrangler.jsonc --command "..."`). Both statements do nothing for a company without a file key:

   ```sql
DELETE FROM supplier_list WHERE tenant_id = '<company>' AND iban_sha256 LIKE 'k1.%' AND EXISTS (SELECT 1 FROM engine_file_keys WHERE tenant_id = '<company>' AND id = 'main');
DELETE FROM account_mark_state WHERE tenant_id = '<company>' AND id = 'main' AND EXISTS (SELECT 1 FROM engine_file_keys WHERE tenant_id = '<company>' AND id = 'main');
   ```

3. The company imports its supplier list again from its own file; it is marked under the new key. A supplier on the list was never on
   file: this approves no payee and pays nothing.

A reading that still carries a mark of the old key says "not compared". This brings back the list only:
an engine's ledger that was converted under the lost key stays closed for payments until that key is found. A company that has to go on
without it starts as a new company from its export, which brings no mark along (`cloud/src/restore.ts`).

### The sealing key: set, and left alone

`OAUTH_TOKEN_KEY` is set on both deployments, `purser-cloud` and `purser-try` (names checked on 22 December, never values).
**Do not set a new one.** Every company's data keys are wrapped by it, and with them its files, tokens and alert targets.

- **Exchanged by mistake.** The Worker compares the secret with the data keys that are stored: while `tenant_deks` names a
  sealing key (`kek_id`, a public id) that is neither the current nor the previous one here, no new data key is made, no
  older file is encrypted, and storing for a company without a data key answers 409 (`sealing_key_unavailable`). So nothing is
  sealed under the wrong key that would be lost when the right one is put back. It is an alarm, `sealing_key_mismatch`, when it is new and
  once a day after, and an error line naming the missing key's id. The way out: put the right secret back. The same holds for
  `PURSER_DEK_PQ_KEY`. With no data key stored at all there is nothing to compare with, and what an older
  Worker sealed under the single key itself (`v1`, `v2`) is not compared.
- **Rotated.** Only with the old value at hand: set it as `OAUTH_TOKEN_KEY_PREVIOUS` first, then the new one as
  `OAUTH_TOKEN_KEY` ([Rotation](#rotation)). Both ids are then known, nothing is refused, and the daily job wraps every data key again. Taken
  away before `left` is 0, the refusal above starts, and ends when it is set again.
- **No copy of it offline.** Cloudflare does not show a secret again, so the value cannot be read back, and a rotation as
  above is not possible. Never overwrite or delete the secret, never delete the Worker, never recreate it under another
  name. The way to a new key is the next point: the Worker still has the old one, and moves everything itself.
- **Lost for good** (overwritten or deleted, and no copy anywhere; never for one that leaked, which is rotated: [Compromise](#compromise)): an explicit act of the operator, never automatic. First
  look for a copy: this gives up every file, token and alert target the lost key held. Then set the new
  `OAUTH_TOKEN_KEY`, and the Worker setting `PURSER_SEALING_KEYS_LOST` to the missing key's id (from the alarm, or
  `SELECT DISTINCT kek_id FROM tenant_deks`; several with commas). From then on each company gets a new data key on its next stored value,
  and each engine a new key; what the lost key sealed does not open (`sealed.unopenable`), the same invoice sent again
  is filed anew, and owners connect accounts and set alert targets again. **Keep the new `OAUTH_TOKEN_KEY` offline from the moment
  this setting is used**, before anything is stored under it: a second loss would have nothing to go back to. The lost
  data keys' rows are marked (`tenant_deks.lost_at`) and never deleted by the daily job, and each engine keeps its old wrapped key: if the
  key is found, set it as `OAUTH_TOKEN_KEY_PREVIOUS`; the files and the engines' older documents open again by themselves, and stay open once
  the daily job has wrapped every data key under the new secret (`left` 0) and the previous one is taken away, with
  the setting left in place or removed. A document or transcription that an engine's
  old key opens is encrypted again under the engine's current key as it is read, so it no longer needs the old one. One limit:
  once a company sets its own KMS key, its engine's old key never opens again, and what was not opened before then stays
  closed: open those documents first. A key this
  cloud has is never treated as lost. The setting stays set. Tested with made-up keys
  (`test/cloud-sealing-key-exchanged.test.ts`); never done on a deployment.

### Changing the sealing key without its old value

Since 25 December 2026 (`cloud/src/sealingChange.ts`), for `OAUTH_TOKEN_KEY` and in the same way for `PURSER_DEK_PQ_KEY`.
Not yet done on a deployment.

1. `npm run sealing-key -- make <file>` makes a key in a file outside the repository and prints its public id. **Keep a copy
   of the file offline first.**
2. `wrangler secret put OAUTH_TOKEN_KEY_NEXT` with the key, and `OAUTH_TOKEN_KEY_NEXT_ID` with the id. The Worker uses the
   next key only when it has exactly that id. A key pasted wrong, which nobody has a copy of, therefore seals nothing: the
   Worker goes on with the current key and logs `sealing_key_next_not_used` with the reason.
3. From then on new data keys are wrapped under the next key, and the daily job wraps the others again, 200 a day. Each new
   wrapping is opened and compared before it takes the old one's place. Everything opens all the time, as the Worker has both keys.
4. `GET /v1/admin/sealing-keys` (and the daily log line `sealing_key_change`) says how many data keys and values still need the old
   key, counted from what is stored, and `old_key_may_go`: 30 days after nothing needed it. Until then a database put back
   to an earlier moment (D1 Time Travel, 30 days) would need it; if that happens, the count and the days start over.
5. **Only when `may_go_now` is true**: `wrangler secret put OAUTH_TOKEN_KEY` with the next key's value, then delete the two
   `_NEXT` secrets. **Overwritten earlier, what is not moved yet is lost for good**, as nobody can read the old value back.

What stops it, with nothing changed: a next key without its id, with another id, or that does not read; an earlier rotation whose
`_PREVIOUS` key is still set; no current key; and a data key in the database that names a key this cloud does not have (a wrong
or missing old key: alarm `sealing_key_mismatch`, state `stopped`). A Worker from before this version does not know the next key:
do not roll back to one during a change (it refuses what is under the next key until the newer one is back; nothing is lost).
Tested with made-up keys: `test/cloud-sealing-change.test.ts`.

### Settings wrapped by a KMS

Since 26 December the session secret and the sealing keys (`SESSION_SECRET`, `OAUTH_TOKEN_KEY`, `PURSER_DEK_PQ_KEY` and their
`_PREVIOUS` and `_NEXT`) can be set wrapped by a KMS outside Cloudflare (`cloud/src/wrappedEnv.ts`). Whoever reads the Worker's
settings then reads `kms1.…` and needs the KMS too, which logs each use and can be told to refuse. It is off until
`PURSER_SETTINGS_KMS_KEY` names a key.

1. Make a symmetric encryption key inside AWS KMS or Google Cloud KMS. Not imported material: it is refused.
2. Give the Worker's own principal the right to describe that one key and to decrypt with it, and nothing else. Your own may
   also encrypt.
3. On your own computer, with the settings below and your own credential in the environment: `npm run wrap-setting -- SESSION_SECRET <file>`,
   and the same for each other setting that is set. It prints the wrapped value and never the value. Keep the offline copy of
   `OAUTH_TOKEN_KEY` and `PURSER_DEK_PQ_KEY` as before: a lost KMS key ends what they opened.
4. Set the wrapped values and `PURSER_SETTINGS_KMS_KEY` in one version of the Worker. A plain one of these settings beside a KMS
   key is refused, and so is a wrapped one without it.

Each isolate asks the KMS once: first what the key is (for encryption, enabled, made inside the KMS), then to open each setting.
When the KMS says no or does not answer, nothing starts: requests get 503 `settings_closed`, jobs and mail wait. There is no plain
fallback. The opened keys are in the Worker's memory while it runs, and its credential at the KMS is itself a setting.
`test/cloud-wrapped-env.test.ts`.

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
- A closed company's sealed tokens are deleted with its records at the end of its retention (`cloud/src/privacy.ts`), and its data keys with them (`tenant_deks`): anything still sealed under them can no longer be opened.
- A retired data key is deleted by the daily job a day after its retirement once no stored value names it, but one that was replaced because its sealing key was declared lost stays until the company's purge (`cloud/src/tenantDek.ts` `destroyRetiredDeks`).

## Algorithms

SHA-256 (hashes of keys, documents, chains), HMAC-SHA256 (sessions, webhooks, export links), ECDSA P-256 / ES256 (passkeys, web push), Ed25519 (the platform's binding signature, signed audit checkpoints), HKDF-SHA256 (each company's checkpoint key from the cloud's checkpoint secret; the sealing key's subkeys per purpose and its key id), AES-256-GCM (sealed tokens and fields), Shamir's Secret Sharing over GF(2^8) (offline backup of the root keys), FROST(Ed25519, SHA-512) (offline threshold signing, `npm run frost`; RFC 9591) and SHAKE256 (ML-DSA's message representative for a KMS: the anchors' ML-DSA-65 half in Google Cloud KMS when the owner sets it up, `src/crypto/signer/googleKmsSigner.ts`), RSASSA-PKCS1-v1_5 with SHA-256 (RS256: only the assertion that exchanges the Cloud KMS service account's key for a short-lived access token, `src/crypto/signer/googleServiceAccount.ts`) ([key-custody.md](key-custody.md)). All from WebCrypto or Node's crypto, except Shamir's Secret Sharing: no dependency offers it, so it is implemented here (`src/crypto/shamir.ts`, its randomness from WebCrypto and its commitment SHA-256; tested, not independently audited); and FROST, implemented here over `@noble/curves`' edwards25519 (`src/crypto/frost/`; RFC 9591's test vectors matched byte for byte; not independently audited). No other algorithm of Purser's own. A change of algorithm is a new key version, never an in-place edit (ASVS V6.2.4 is open for the signed records).

## Inventory

Every secret the code reads. Crypto-period: the longest a value is used before it is replaced. "Public" marks the public half of a pair, listed so the pair is managed together.

### Purser Cloud (`purser-cloud`, `purser-try`; Worker secrets)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `SESSION_SECRET` | HMAC-SHA256 key for session tokens, step-up proofs, connector access tokens and export links | Worker secret | maintainer | 1 year; at once on suspicion (ends every session) |
| `SESSION_SECRET_PREVIOUS` | The `SESSION_SECRET` before the last one, set only while it is being changed, so that sessions made just before still end in their own time; it signs nothing new | Worker secret | maintainer | Removed 8 hours after the change (cloud/src/auth.ts); at once on suspicion |
| `ADMIN_KEYS` | The platform admin keys' ids, scopes, expiries and SHA-256 hashes (never a key) | Worker secret | maintainer; each key its holder | each key 90 days at most |
| `ADMIN_TOKEN_SHA256` | The legacy shared admin token's hash, to be deleted once `ADMIN_KEYS` is set | Worker secret | maintainer | retire now (owner action) |
| `LOG_SINK_URL` | Both Workers' security log sink (src/ops/logShip.ts, cloud/src/logShip.ts, worker/src/logShipDesk.ts): a Logpush-compatible https endpoint | Worker secret, on purser-cloud, purser-try and kit11 | maintainer | with its token |
| `LOG_SINK_TOKEN` | The sink's bearer token: only in the Authorization header, never logged | Worker secret, on each of the three Workers | maintainer | 1 year; at once on suspicion |
| `PURSER_NIGHTLY_COPY` | Where each company's engine puts its own sealed copy at night (cloud/src/engine/nightlyCopy.ts): the owner's public key, the seed the copies are signed with, and a bucket key that can only add files. Unset: none is made | Worker secret | maintainer | 1 year; at once on suspicion (a new bucket key, and a new seed whose public half is pinned where copies are checked) |
| `OAUTH_TOKEN_KEY` | AES-256-GCM key sealing partner OAuth tokens and, since 30 November, the webhook signing secret, alert targets and chat hooks (without it none of those is stored); each purpose under its own HKDF subkey, each value naming its key id. Since 10 December the KEK: it wraps each company's data keys (`tenant_deks`, `cloud/src/tenantDek.ts`), which seal the values | Worker secret | maintainer | 1 year, by `OAUTH_TOKEN_KEY_PREVIOUS` and re-wrapping (Rotation) |
| `OAUTH_TOKEN_KEY_PREVIOUS` | The sealing key before a rotation, set only during one: it opens what it sealed (and unwraps the data keys it wrapped) and seals nothing; the daily job wraps every data key and seals every older value again under `OAUTH_TOKEN_KEY` | Worker secret | maintainer | removed once the daily job logs `left` 0 |
| `OAUTH_TOKEN_KEY_NEXT` | The next `OAUTH_TOKEN_KEY` of a planned change: the Worker, which still has the current one, moves everything to it (`cloud/src/sealingChange.ts`; [how](#changing-the-sealing-key-without-its-old-value)); not used unless `OAUTH_TOKEN_KEY_NEXT_ID` is its id | Worker secret | maintainer | only during a change; then it becomes `OAUTH_TOKEN_KEY` |
| `OAUTH_TOKEN_KEY_NEXT_ID` | The public id of that next key, made from the owner's own copy (`npm run sealing-key`); tells nothing of the key | Worker secret | maintainer | as `OAUTH_TOKEN_KEY_NEXT` |
| `PURSER_DEK_PQ_KEY` | Since 12 December: the X-Wing (X25519 + ML-KEM-768) decapsulation key of the data keys' inner wrap (`cloud/src/tenantDek.ts`, `w2`): with it set every company's data key is wrapped under both it and `OAUTH_TOKEN_KEY`, and a company whose keys are all hybrid refuses a classical-only wrapping (docs/security/post-quantum.md) | Worker secret | maintainer | 1 year, by `PURSER_DEK_PQ_KEY_PREVIOUS` and the daily job's re-wrap |
| `PURSER_DEK_PQ_KEY_PREVIOUS` | The post-quantum key before a rotation, set only during one: it opens the inner wraps it made; the daily job (`hybridWrapDeks`) wraps every data key again under `PURSER_DEK_PQ_KEY` | Worker secret | maintainer | removed once no data key names it (`tenant_deks_hybrid_wrapped` logs none left) |
| `PURSER_DEK_PQ_KEY_NEXT` | The next `PURSER_DEK_PQ_KEY` of a planned change: the Worker, which still has the current one, moves everything to it (`cloud/src/sealingChange.ts`; [how](#changing-the-sealing-key-without-its-old-value)); not used unless `PURSER_DEK_PQ_KEY_NEXT_ID` is its id | Worker secret | maintainer | only during a change; then it becomes `PURSER_DEK_PQ_KEY` |
| `PURSER_DEK_PQ_KEY_NEXT_ID` | The public id of that next key, made from the owner's own copy (`npm run sealing-key`); tells nothing of the key | Worker secret | maintainer | as `PURSER_DEK_PQ_KEY_NEXT` |
| `PURSER_SETTINGS_KMS_KEY` | Not a secret: since 26 December the name of the KMS key that wraps the session secret and the sealing keys ([how](#settings-wrapped-by-a-kms)), an AWS key's ARN or a Cloud KMS key's name; unset nothing is wrapped | Worker var | maintainer | as long as the KMS key |
| `PURSER_SETTINGS_AWS_ACCESS_KEY_ID` | The Worker's own IAM principal at that AWS key: `kms:DescribeKey` and `kms:Decrypt` on it, nothing else | Worker secret | maintainer | 90 days; at once on suspicion |
| `PURSER_SETTINGS_AWS_SECRET_ACCESS_KEY` | The secret half of that principal's access key | Worker secret | maintainer | 90 days; at once on suspicion |
| `PURSER_SETTINGS_GCP_SERVICE_ACCOUNT` | Or a Google service account's JSON key, which may view that Cloud KMS key and decrypt with it, nothing else | Worker secret | maintainer | 90 days; at once on suspicion |
| `PURSER_DEK_CLASSICAL_REFUSED` | Since 12 December: "1" refuses every data key wrapped classically only (`w1`), read or written, for every company: the no-downgrade anchor outside the database (the `tenant_pq_policy` row is defence in depth only). Set once the daily job logs `tenant_deks_hybrid_wrapped` with `classical_left` 0 | Worker setting | maintainer | stays set |
| `PILOT_SHARE_KEY` | Since 21 December: HMAC key of a trial report's share link in the pilot in 5 minutes (`cloud/src/try/pilotFive.ts`); at least 32 characters, else no report is shared (503) | Worker secret (purser-try) | maintainer | 1 year; at once on suspicion (a new key ends every shared link) |
| `PURSER_SEALING_KEYS_LOST` | Since 22 December, only after a loss (never for a key that leaked): the public ids of sealing keys the operator declares lost for good, so that new data keys may be made beside what they wrapped ([The sealing key: set, and left alone](#the-sealing-key-set-and-left-alone)); no secret | Worker setting | maintainer | stays set |
| `PURSER_PLAIN_FILES_REFUSED` | Since 22 December: "1" refuses every company file that stands unencrypted, whatever the database says: the no-downgrade anchor outside it ([The company's files](#the-companys-files)). Set once every company's older files are encrypted | Worker setting | maintainer | stays set |
| `PURSER_SEAL_ACCOUNTS` | Since 24 December: "on" converts each company's ledger, when its engine next opens, to accounts as marks under the company's own key with account numbers and read text encrypted, and lets the daily job do the same for the cloud's supplier lists and readings ([A company's accounts](#a-companys-accounts)). Off until the owner sets it: a company converted once cannot go back, and a lost key then ends its payments. Not a secret | Worker setting | maintainer | stays set |
| Each file's key (`sealed_files`) and each engine's (`engine_file_keys`) | Since 22 December: a random AES-256 key per file, and one per company for its engine's documents, stored only wrapped under the company's `documents` data key or its own KMS key | D1, wrapped | the code | the file's life; wrapped again when the data key is rotated; deleted with the company |
| Each company's data keys (`tenant_deks`) | One AES-256-GCM key per company and purpose sealing its tokens, fields and, since 22 December, its files' keys (`v4`); 32 random bytes, stored only wrapped by `OAUTH_TOKEN_KEY`, never exported or restored | D1, wrapped | the code (the daily job) | 1 year (`DEK_MAX_AGE_DAYS`), and on demand (`rotateTenantDek`); deleted when retired and unused, and with the company |
| `AIRWALLEX_OAUTH_CLIENT_SECRET` | Airwallex OAuth client secret (Connect Airwallex) | Worker secret | maintainer | 1 year, or as Airwallex requires |
| `MONEYBIRD_OAUTH_CLIENT_SECRET` | Moneybird OAuth client secret (Connect Moneybird) | Worker secret | maintainer | 1 year |
| `AIRWALLEX_PARTNER_WEBHOOK_SECRET` | Checks Airwallex platform webhooks' signatures | Worker secret | maintainer | 1 year, with Airwallex |
| `AIRWALLEX_PARTNER_WEBHOOK_SECRET_NEXT` | The next one while it is replaced at Airwallex: an event signed with either is taken (`cloud/src/connect.ts`) | Worker secret | maintainer | only during a change |
| `RESEND_API_KEY` | Optional: with `ALERT_EMAIL_FROM` set too, Purser Cloud's e-mail goes through Resend. Without it Cloudflare's Email Sending carries it, through a binding that needs no key (cloud/src/mailOut.ts) | Worker secret | maintainer | 1 year |
| `TWILIO_AUTH_TOKEN` | Sends approval alerts by WhatsApp | Worker secret | maintainer | 1 year |
| `KIT11_ANTHROPIC_API_KEY` | Claude in the engine (capped spend), also the runner's | Worker secret; runner environment; GitHub secret of the AI workflows | maintainer | 90 days |
| `AWS_BEARER_TOKEN_BEDROCK` | Since 21 December, optional: an Amazon Bedrock API key, sent as a bearer token to Bedrock in the region `AI_BEDROCK_REGION` names, for the Claude fallback hop when Anthropic's API is down, slow or rate-limited (`src/lib/aiChain.ts`). Read only when `AI_BEDROCK_REGION` and `AI_BEDROCK_MODELS` are set too, all three parse; otherwise the hop stays off and one line names which setting failed, never its value. It carries the same prompts the Claude key does and approves nothing; redacted from logs (`src/lib/redact.ts`). Give it a Bedrock-only identity in AWS, limited to InvokeModel on the models the map names | Worker secret (Purser Cloud, the site Worker); runner environment | maintainer | 90 days, as the Claude key, or at once on suspicion: a new key in AWS, `wrangler secret put`, then revoke the old one |
| `TRY_BOTCHECK_SECRET` | Signs the hands-on demo's bot-check answers | Worker secret | maintainer | 1 year |
| `TURNSTILE_SECRET` | Cloudflare Turnstile server secret for public starts | Worker secret | maintainer | 1 year |
| `XERO_OAUTH_CLIENT_SECRET` | Xero OAuth client secret (Connect Xero, per company) | Worker secret | maintainer | 1 year, or as Xero requires |
| `QUICKBOOKS_OAUTH_CLIENT_SECRET` | QuickBooks Online OAuth client secret | Worker secret | maintainer | 1 year, or as Intuit requires |
| `EXACT_OAUTH_CLIENT_SECRET` | Exact Online OAuth client secret | Worker secret | maintainer | 1 year |
| `OIDC_GOOGLE_CLIENT_SECRET` | Sign in with Google: the OAuth client secret | Worker secret | maintainer | 1 year |
| `OIDC_MICROSOFT_CLIENT_SECRET` | Sign in with Microsoft: the client secret | Worker secret | maintainer | at most 2 years (Microsoft's limit) |
| `OIDC_MICROSOFT_CERT_KEY` | Sign in with Microsoft by `private_key_jwt` (X-PLAN-008): the RSA private key (PKCS#8 PEM) of the certificate credential on the app registration; set, the client secret is not read or sent | Worker secret | maintainer | the certificate's life; at once on suspicion |
| `OIDC_MICROSOFT_CERT_THUMBPRINT_S256` | Its certificate's SHA-256 thumbprint (`x5t#S256`, base64url): public, kept beside the key | Worker secret | maintainer | with the certificate |
| `OIDC_GITHUB_CLIENT_SECRET` | Sign in to the portal with GitHub: the OAuth app's client secret (with OIDC_GITHUB_CLIENT_ID, not secret; another app than the pilot form's) | Worker secret (purser-cloud) | maintainer | 1 year; at once on suspicion |
| `OIDC_APPLE_PRIVATE_KEY` | Sign in with Apple: the private key (.p8) that signs the client-secret JWT | Worker secret | maintainer | 1 year, by a new key at Apple |
| `PASS_KEY_PEM` | Apple Wallet passes: the private key of the company's Pass Type ID certificate, which signs each agent card's pass (cloud/src/walletPass.ts); with `PASS_CERT_PEM`, `PASS_WWDR_PEM`, `PASS_TYPE_ID` and `TEAM_ID` (public) | Worker secret | maintainer | yearly, with the Pass Type ID certificate (Apple: one year) |
| `OIDC_APPLE_KEY_ID` | Public: the id of that Apple key, named in the JWT's header | Worker secret or var | maintainer | with its private key |
| `PURSER_CLOUD_CHECKPOINT_KEY` | Signed audit checkpoints in the hosted engine (30 Nov): at least 32 random bytes (`openssl rand -base64 32`); each company's Ed25519 checkpoint key is derived from it with HKDF-SHA256 and the company's id (`cloud/src/engine/checkpoints.ts`), so one company's key signs nothing for another. Unset: checkpoints off, as before. Only in the Worker's env: never in D1, the object's storage or a log | Worker secret | maintainer | 1 year, or at once on suspicion, by `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` (Rotation) |
| `PURSER_CLOUD_CARD_KEY` | The A2A agent card's signature (v1.7.0): at least 32 random bytes (`openssl rand -base64 32`); the card's Ed25519 key is derived from it (`cloud/src/cardSignature.ts`) and signs a JWS (EdDSA) over the canonical card. Since 21 Dec 2026 an ML-DSA-65 key is derived from it too (HKDF info `agent-card/ml-dsa-65`) and signs a second JWS (RFC 9964) over the same card: a new value changes both key ids. Unset: the card is served unsigned and says so. Only in the Worker's env: never in D1 or a log | Worker secret | maintainer | 1 year, or at once on suspicion: a new value changes the card's key id, and a client that pinned the old one must take the new one |
| `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS` | The checkpoint secret before a rotation, set only during one: each company's old key hands its chain to its new key at the engine's next start; the security-event checkpoints move to the new key at the next daily run; delete it only after both | Worker secret | maintainer | removed once every company's engine has started after the rotation |
| `PURSER_CLOUD_CHECKPOINT_PQ_KEY` | Optional, since 26 December: the secret of the ML-DSA-65 half alone, of each company's checkpoints, key log, approval log, exports and security checkpoints (`cloud/src/engine/checkpoints.ts`, `cloud/src/keylog/setup.ts`, `cloud/src/pqSigning.ts`), at least 32 random bytes and never the value of `PURSER_CLOUD_CHECKPOINT_KEY`; not set, that half comes from the first secret too | Worker secret | maintainer | with `PURSER_CLOUD_CHECKPOINT_KEY` |
| `PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS` | The one before it, set only while it changes: each company's chain hands itself over at its engine's next start | Worker secret | maintainer | deleted once every company's engine has started since and the daily run has been |
| `PURSER_GCP_KMS_ML_DSA_KEY` | Not a secret: the Google Cloud KMS key version (`projects/<project>/locations/<EU location>/keyRings/<ring>/cryptoKeys/<key>/cryptoKeyVersions/<n>`, algorithm `PQ_SIGN_ML_DSA_65_EXTERNAL_MU`) that makes the ML-DSA-65 half of every company's checkpoint anchor (10 Dec; `src/crypto/signer/googleKmsSigner.ts`, `cloud/src/engine/checkpoints.ts`). Used only when its public key's SHA-256 is pinned in `docs/security/kms-public-keys.json`; set with `PURSER_GCP_KMS_CREDENTIALS`, and one without the other fails closed. Neither set: the local checkpoint key signs, as before | Worker var | maintainer | with the KMS key version: a new version is pinned, committed and deployed before it is named here ([runbooks/google-kms-signer.md](runbooks/google-kms-signer.md)) |
| `PURSER_GCP_KMS_CREDENTIALS` | The JSON key of the service account that may ask Cloud KMS to sign with that key version (roles `roles/cloudkms.signer` and `roles/cloudkms.publicKeyViewer`, on that key only). Purser Cloud makes a one-hour OAuth access token from it, scope `cloudkms` only (`src/crypto/signer/googleServiceAccount.ts`), kept in the isolate's memory. Signs nothing of Purser's itself: a leak lets its holder ask the KMS to sign until the service account key is deleted, each call in Cloud Audit Logs once Data Access logs are on for Cloud KMS. Never logged, never in an error, never in D1 | Worker secret | maintainer | 90 days, or at once if exposed (a second service account key, `wrangler secret put`, then delete the first) |
| `APPROVAL_KEY_COOLING_HOURS` | Not a secret: the cooling-off before a new approval key may approve (72 h by default) | Worker var | maintainer | not applicable |
| `ALERT_TARGET_DELAY_HOURS` | Not a secret: how long a new or changed alert target, webhook or chat hook hears nothing unless a second owner confirms it (24 h by default; security review, 30 Nov) | Worker var | maintainer | not applicable |
| `ENGINE_JURISDICTION` | Not a secret: where a company made from now on gets its engine object (`eu` by default, or `global`) | Worker var | maintainer | not applicable |

### The site and relay (`kit11`; Worker secrets)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `RELAY_TOKEN` | The bearer the runner reaches the relay with (derived from the Cloudflare token unless set). The site Worker also derives two keys of its own from it, never the token itself: the pilot sign-in's cookie and ticket key (HMAC label `purser/pilot-signin/v1`) and, since 21 Dec 2026, the rate limits' daily address key (`purser/edge-limit/v1`, then the UTC day; worker/src/edgeLimit.ts), so a network address is never kept: rotating the token resets both (open sign-ins and today's counters) | Worker secret; runner environment | maintainer | with `CLOUDFLARE_API_TOKEN`, 1 year |
| `RELAY_TOKEN_NEXT` | The next relay token during a rotation: the relay takes a sync signed under it or `RELAY_TOKEN`; set only while rotating | Worker secret | maintainer | deleted once `RELAY_TOKEN` holds the new value |
| `UPTIME_EMAIL_WEBHOOK_URL` | The uptime alerts' e-mail sending webhook (src/ops/uptime.ts); a webhook URL is its own credential; the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_EMAIL_WEBHOOK_TOKEN` | Its bearer token; the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_NTFY_URL` | The uptime alerts' ntfy topic URL (the topic name is the credential on a public server); the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_NTFY_TOKEN` | Its bearer token (ntfy access token); the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `UPTIME_SLACK_WEBHOOK_URL` | The uptime alerts' Slack-compatible incoming webhook (its URL is the credential); the same name as a GitHub secret for uptime-probe.yml and dast-zap-nightly.yml's report job | Worker secret (kit11); GitHub secret | maintainer | 1 year; at once on suspicion |
| `PILOT_NTFY_URL` | The ntfy topic URL the owner is told of each stored pilot request on (worker/src/pilotDesk.ts; the notice carries only the reference and a link to the inbox; the topic name is still a credential) | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `PILOT_NTFY_TOKEN` | Its bearer token (ntfy access token), when the topic needs one | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `OPERATOR_NTFY_URL` | The platform operator's ntfy topic (an https URL) for new security alarms (cloud/src/alarmPush.ts: the rule, never the company or a detail), admin sign-ins, and testers' feedback (cloud/src/app.ts operatorPing: the company and the kind, never the text). Unset: no alarm reaches a phone, and the log says `alarm_push_off` | Worker secret (purser-cloud) | maintainer | 1 year; at once on suspicion |
| `OPERATOR_SECOND_NTFY_URL` | A second ntfy topic (an https URL) for a security alarm nobody has seen after half an hour (cloud/src/alarmPush.ts): a second person, or a second way to the same one; the rule only, never the company or a detail | Worker secret (purser-cloud) | maintainer | 1 year; at once on suspicion |
| `MAIL_ROUTE_TOKEN` | A Cloudflare API token that may only edit the Email Routing rules of the purseragent.com zone (cloud/src/mailRoute.ts): a new company's address `<slug>@in.purseragent.com` is routed to the Worker when it is made; it only lists rules and adds one, never changes or deletes one | Worker secret (purser-cloud) | maintainer | 1 year; at once on suspicion |
| `OPERATOR_NTFY_TOKEN` | Its bearer token (ntfy access token), when the topic needs one | Worker secret (purser-cloud) | maintainer | 1 year; at once on suspicion |
| `PURSER_DECOY_KEY` | What the decoys' pages, their addresses and their login phrases are made from (src/decoys/pages.ts): it opens nothing, and who has it can tell a decoy from a real address. At least 32 characters; the same value on every host. Unset: there are no decoys | Worker secret (purser-cloud, purser-try, kit11); a setting of the Node host | maintainer | 1 year; at once on suspicion. A phrase given out before it is then no longer known |
| `PURSER_DECOYS_STOP` | Anything in it switches the decoys off at once; no secret in itself | Worker secret (purser-cloud, purser-try, kit11); a setting of the Node host | maintainer | deleted to switch them on again |
| `PLANTED_HONEYTOKENS` | The ids (`kHONEY…`) of the honeytokens the owner planted, comma-separated: only one of those sends a push to the owner's phone (cloud/src/alarmPush.ts), and without the list none does; every use is still logged and raises the alarm | Worker secret (purser-cloud) | maintainer | Changed when a honeytoken is planted or removed |
| `PILOT_SEAL_KEY` | Seals the pilot desk's requests at rest (name, address, sample invoice, optional fields), the owner's records of companies (`crm_*`; worker/src/crmDesk.ts), and everything of a company or a person on the Growth desk (`growth_leads`, `growth_drafts`, `growth_sent`, `growth_blocked`; worker/src/growthDesk.ts) (AES-256-GCM, a key per row by HKDF; worker/src/pilotSeal.ts), while it is set; at least 32 characters, else nothing is sealed and /inbox says so, and the Growth desk stores no company at all | Worker secret (kit11) | maintainer | 1 year, with a previous key (Rotation); at once on suspicion |
| `GITHUB_READ_TOKEN` | Optional, since 22 December: a fine-grained GitHub token that reads public repositories only, so Watch (src/company/watchReads.ts) can ask which scheduled checks failed without being turned away; sent to api.github.com only | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `PILOT_SEAL_KEY_PREVIOUS` | The seal key before a rotation: opens what it sealed until the hourly job has sealed it again under `PILOT_SEAL_KEY`; set only while rotating | Worker secret (kit11) | maintainer | deleted once the desk says "The old key may go": every count in `sealing.under_previous_key` is 0: `files`, `fields`, `who`, `growth` and `records`; then kept offline 30 days more, because a restore can need it |
| `PILOT_TICKET_KEY` | Since 21 December: HMAC key of the short-lived ticket with which a visitor signed in on the site starts the pilot in 5 minutes on purser-try (`src/business/pilotTicket.ts`): kit11 signs it, purser-try checks it, so both hold the same value; at least 32 characters, else no pilot starts | Worker secret (kit11 and purser-try) | maintainer | 1 year; at once on suspicion, on both Workers together |
| `PILOT_OWNER_EMAILS` | Who may open /inbox by signing in at Cloudflare Access (worker/src/inboxSession.ts): the owner's address. Unset or empty, nobody can, and an existing session opens nothing; the typed inbox key still works. Set it before the deploy | Worker secret (kit11) | maintainer | when the owner's address changes |
| `PILOT_INBOX_KEY` | The owner's key to /inbox (worker/src/pilotDesk.ts): reads the pilot requests and sets their status, and is the only key to Today, the records and Growth (on a deployment without one the relay token opens the requests, never those, and no copy or erasure by e-mail address, which reaches them); at least 32 characters, else it opens nothing | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `PILOT_TELEGRAM_BOT_TOKEN` | The Telegram bot the owner is told of each stored pilot request through (from @BotFather; the notice carries the reference, the name and the work e-mail address) | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `PILOT_TELEGRAM_CHAT_ID` | The owner's Telegram chat the bot writes to (an identifier, kept as a secret with its token) | Worker secret (kit11) | maintainer | with PILOT_TELEGRAM_BOT_TOKEN |
| `PILOT_WHATSAPP_PHONE` | The owner's own WhatsApp number CallMeBot writes to (personal data, kept as a secret) | Worker secret (kit11) | maintainer | with PILOT_WHATSAPP_APIKEY |
| `PILOT_WHATSAPP_APIKEY` | The owner's CallMeBot API key for that number | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `OAUTH_GITHUB_CLIENT_SECRET` | The GitHub OAuth app's client secret for the pilot form's "Continue with GitHub" (worker/src/pilotSignin.ts; with OAUTH_GITHUB_CLIENT_ID, not secret); used only server side to exchange a code; unset, the button is not shown | Worker secret (kit11) | maintainer | 1 year; at once on suspicion (GitHub: Developer settings, the app, generate a new secret) |
| `OAUTH_GOOGLE_CLIENT_SECRET` | The Google OAuth client's secret for "Continue with Google" (with OAUTH_GOOGLE_CLIENT_ID); used only server side; unset, the button is not shown | Worker secret (kit11) | maintainer | 1 year; at once on suspicion (Google Cloud console, Credentials, reset the secret) |
| `OAUTH_MICROSOFT_CLIENT_SECRET` | The Microsoft Entra app's client secret for "Continue with Microsoft" (with OAUTH_MICROSOFT_CLIENT_ID); used only server side; unset, the button is not shown | Worker secret (kit11) | maintainer | at most 24 months (Entra's own limit); at once on suspicion |
| `PILOT_DISCORD_WEBHOOK_URL` | The owner's Discord channel webhook for each stored pilot request (its URL is the credential) | Worker secret (kit11) | maintainer | 1 year; at once on suspicion |
| `PILOT_EMAIL_TO` | The owner's address that is e-mailed the reference of each stored pilot request, and the inbox link, through the send_email binding PILOT_EMAIL (worker/src/pilotMail.ts); not a credential, kept as a secret so the address is not in the repository; a verified destination address in Cloudflare Email Routing | Worker secret (kit11) | maintainer | when the address changes |
| `PILOT_EMAIL_FROM` | Optional: the sender, an address on purseragent.com (default pilot@purseragent.com) | Worker secret (kit11) | maintainer | when the address changes |
| `AIRWALLEX_API_KEY` | Airwallex sandbox API key (the relay's and the runner's) | Worker secret; runner environment | maintainer | 90 days |
| `AIRWALLEX_PAYOUT_API_KEY` | Airwallex sandbox key for the payout demo | Worker secret | maintainer | 90 days |
| `AWX_ACT_API_KEY` | Airwallex sandbox key for the act tab; its place is the bank gateway's own Worker (`purser-gateway`) | Worker secret | maintainer | 90 days |
| `AIRWALLEX_CLIENT_ID` | The Airwallex sandbox client id paired with AIRWALLEX_API_KEY (an identifier, kept as a secret so it is not in config) | Worker secret (kit11) | maintainer | with AIRWALLEX_API_KEY |
| `AWX_CARDS_WRITE` | The switch that lets kit11's gateway issue and change sandbox cards ("on" or unset); not a key | Worker secret (kit11) | maintainer | on change |
| `AWX_GATEWAY_WRITE` | The switch that lets kit11's Airwallex gateway make sandbox writes for Purser Cloud's pilots ("on" or unset); not a key; on since 10 December for the pilot sandbox | Worker secret (kit11) | maintainer | on change |
| `AWX_GATEWAY_PROOF` | The switch that makes the same gateway refuse a money call without its signed terms and signature ("on" or unset); not a key; a proof that does not hold is refused either way | Worker secret (kit11) | maintainer | on change |
| `METAL_RPC_URL` | The Alta (formerly Metal) testnet RPC endpoint, which can carry the provider's access key in its path | Worker secret (kit11) | maintainer | 90 days |
| `AIRWALLEX_WEBHOOK_SECRET` | Checks Airwallex webhooks' signatures at the relay | Worker secret | maintainer | 1 year, with Airwallex |
| `AIRWALLEX_WEBHOOK_SECRET_NEXT` | The secret of a new subscription while it takes over: an event signed with either is taken, at the relay and, from the second line of its own file, at the runner (`src/lib/secretOverlap.ts`) | Worker secret (kit11) | maintainer | from `npm run cards -- webhook --replace` to `--finish` |
| `AIRWALLEX_REMOTE_AUTH_SECRET` | Checks that a question about a card charge comes from Airwallex, at the relay (`worker/src/cardAsk.ts`) and again at the runner, which keeps its own copy (`src/airwallex/remoteAuthConfig.ts`) | Worker secret, and a file in the runner's keys folder | maintainer | 1 year, with Airwallex (`npm run cards -- remote-auth on` sets it in both places) |
| `AIRWALLEX_REMOTE_AUTH_SECRET_NEXT` | The next shared secret for card questions while it is replaced: a question signed with either is taken | Worker secret (kit11) | maintainer | only during a change |
| `ANTHROPIC_API_KEY` | Claude at the relay (capped) and in scripts | Worker secret; owner's environment | maintainer | 90 days |
| `WEB_BOT_AUTH_KEY` | Web Bot Auth (worker/src/webBotAuth.ts): an Ed25519 private JWK that signs the site's hourly status checks (RFC 9421, tag web-bot-auth) and the key directory at /.well-known/http-message-signatures-directory, which publishes its public part only. Made on the owner's machine by `scripts/web-bot-auth-key.ts` and piped straight into `wrangler secret put`, never written to a file. Unset or malformed: nothing is signed and the directory answers 404. It signs no money-path request and approves nothing | Worker secret (kit11) | maintainer | 1 year, or at once on suspicion: put the new key in `WEB_BOT_AUTH_KEY_NEXT` for at least a day (the directory's cache lifetime), then move it here and delete the old one |
| `WEB_BOT_AUTH_KEY_NEXT` | The next Web Bot Auth key during a rotation: published in the directory beside `WEB_BOT_AUTH_KEY` (and signing it), not used to sign requests; set only while rotating | Worker secret (kit11) | maintainer | deleted once `WEB_BOT_AUTH_KEY` holds the new key |
| `VAPID_PRIVATE_KEY` | Signs web push messages (P-256) | Worker secret | maintainer | 2 years (rotating re-subscribes every device) |
| `VAPID_PUBLIC_KEY` | Public: the VAPID pair's public half | Worker secret | maintainer | with its private key |

### The runner and scripts (the owner's computer: the keychain or a secret manager, key files)

| Name | Purpose | Where it lives | Owner | Crypto-period |
|---|---|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Deploys and reads the Workers; the relay token is derived from it | owner's environment; GitHub environment secrets of deploy.yml's targets | maintainer | 1 year |
| `CLOUDFLARE_READ_TOKEN` | Reads what Cloudflare runs (Workers Scripts, Queues, Account Settings (the audit log), Access apps, R2 storage, Zone Settings, DNS, Workers Routes, Zone WAF and Dynamic Redirect, all Read, nothing else) for `npm run cloud:drift` (scripts/cloud-drift.ts) and `npm run account:activity` (src/ops/accountActivity.ts); sent only to api.cloudflare.com, never printed. The GitHub environment `live-watch` takes a secret of the same name for live-watch.yml | owner's environment; GitHub environment secret | maintainer | 1 year |
| `AZURE_CLIENT_ID` | Which app `azure-check.yml` signs in as at Azure. An identifier, not a secret: the sign-in is GitHub's own OIDC token, for this repository and the environment `azure` alone, so there is no Azure password or key to keep. A GitHub secret only so that the public log does not show it | GitHub environment secret (`azure`) | maintainer | not applicable: an identifier, renewed when the app or subscription is |
| `AZURE_TENANT_ID` | The Azure directory that sign-in goes to; an identifier, as `AZURE_CLIENT_ID` | GitHub environment secret (`azure`) | maintainer | not applicable: an identifier, renewed when the app or subscription is |
| `AZURE_SUBSCRIPTION_ID` | The Azure subscription of the separate sandbox; an identifier, as `AZURE_CLIENT_ID` | GitHub environment secret (`azure`) | maintainer | not applicable: an identifier, renewed when the app or subscription is |
| `AZURE_ADMIN_KEYS` | The hashes of the admin's keys of the Azure sandbox, as `npm run cloud:admin-key` prints them, never a key itself (`infra/azure/deploy.sh` refuses one). Another key than the live cloud's. A GitHub secret so that the public log does not show whose they are | GitHub environment secret (`azure`) | maintainer | 90 days: a new admin key, a new entry |
| `AZURE_ALLOWED_RANGES` | Optional: the address ranges that may reach the Azure sandbox. Not a secret by itself, but it says where the owner sits | GitHub environment secret (`azure`) | maintainer | not applicable: changed when the place changes |
| `AZURE_PARTS_VALUES` | What the parts of the Azure sandbox that are switched on must be told: names of made-up companies, a mail address for alarms, ids of applications. No password belongs in it: those go into the sandbox's own vault. A GitHub secret so that the public log does not show it | GitHub environment secret (`azure`) | maintainer | not applicable: changed when a part changes |
| `OWNER_READ_TOKEN` | A fine-grained GitHub token of the owner's for this repository alone, that may only read its administration, the names of its secrets and its webhooks: whether a deploy key, a webhook or a secret is new or changed (`npm run account:activity`, src/ops/accountActivity.ts); sent only to api.github.com, never printed | GitHub environment secret (`live-watch`); owner's environment | maintainer | 90 days (it expires) |
| `GITHUB_TOKEN` | Optional, for `npm run deploy` (scripts/deploy.ts): records each deploy as a GitHub Deployment (deployments: write); sent only to api.github.com, never printed. In deploy.yml it is the job's own token | owner's environment, or the workflow job's token | maintainer; GitHub for the job's token | a fine-grained token of 90 days at most; the job's token lasts the job |
| `GH_TOKEN` | The same as `GITHUB_TOKEN`, read when that is not set (the GitHub CLI's name) | owner's environment | maintainer | as `GITHUB_TOKEN` |
| `PURSER_CLOUD_KEY` | The runner's sync key to Purser Cloud (scope sync) | runner environment | company owner | 90 days (expires) |
| `PURSER_ADMIN_TOKEN` | An admin key of a local Worker, made for one run of the smoke or load script (`scripts/scriptAdmin.ts`); a deployed Worker refuses a key without its admin's passkey | owner's environment, per run | its holder | the run |
| `PURSER_ADMIN_SESSION` | A platform admin's session, from their own passkey sign-in, for a script that asks a deployed Worker (`scripts/freeze.ts`, the smoke scripts) | owner's environment, per run | its holder | 8 hours |
| `PURSER_ADMIN_STEP_UP` | The passkey step-up of that same sign-in; the session alone does nothing | owner's environment, per run | its holder | 5 minutes |
| `PURSER_PLATFORM_PUBLIC_KEY` | Public: checks Purser Cloud's Ed25519 account bindings | runner environment | maintainer | with the platform binding key |
| `PURSER_LEDGER_KEY_FILE` | Names the file holding the owner's 256-bit key that seals and opens the runner's ledger backups (`npm run ledger-backup`, [pq-encryption.md](pq-encryption.md)); 32 random bytes from `npm run ledger-backup -- keygen`, mode 0600, outside any repository; on a server a systemd credential sealed to the TPM (`systemd-creds encrypt --with-key=tpm2`) | a file on the runner's machine, or `$CREDENTIALS_DIRECTORY` | company owner | 1 year, or at once on suspicion: new backups under the new key; keep the old key (offline) as long as backups sealed with it are kept |
| `NPM_TOKEN` | Optional, read-only: lets `scripts/owner-account-check.ts` read the npm account's 2FA mode; sent only to registry.npmjs.org, never printed | owner's environment, for one run | maintainer | a read-only token of 7 days at most, deleted after the run |
| `MS_GRAPH_TOKEN` | Optional (`UserAuthenticationMethod.Read`): lets `scripts/owner-account-check.ts` read the sign-in methods of an Entra ID mailbox; sent only to graph.microsoft.com, never printed | owner's environment, for one run | maintainer | the token's own lifetime (about an hour) |
| `PURSER_SECRET_STORE` | Not a secret: which secret store the runner reads its secrets from at start (`keychain`, the default; `command`; `systemd`; `env`), `src/ops/startGate.ts` | runner environment | maintainer | not applicable |
| `PURSER_SECRET_COMMAND` | Not a secret: the secret manager's command (a JSON argv with `{name}`) when the store is `command`, run without a shell | runner environment | maintainer | not applicable |
| `CREDENTIALS_DIRECTORY` | Not a secret: set by systemd for a service, the folder of its decrypted credentials, read when the store is `systemd` | systemd | the machine's administrator | per service start |
| `PURSER_BACKUP_VERIFY_KEY_FILE` | Path of the recipient secret key file that opens the scheduled ledger backups when they are sealed to a recipient (`PURSER_BACKUP_TO`), so `npm run up` can test each backup by opening it (`src/ops/scheduledBackup.ts`); unset with a local key, which opens them itself. Keep it on the runner only when the owner accepts that the runner can open its backups | a file on the runner's machine, mode 0600 | company owner | as the recipient key |
| `PURSER_LEDGER_KEY` | The same key given inline (64 hex or 43 base64url characters), when no file can be used; less good, as an environment is seen further than a file | runner environment | company owner | as `PURSER_LEDGER_KEY_FILE` |
| `KIT11_RELAY_TOKEN` | The relay bearer as set by hand (else derived) | runner environment; GitHub environment secret of `kit11` | maintainer | with `RELAY_TOKEN` |
| `PURSER_CLOUD_KEY_FILE` | Where the runner keeps its API key to Purser Cloud, which then renews itself (`src/lib/cloudKeyFile.ts`); not set: the key in `PURSER_CLOUD_KEY` lasts its 90 days | a file (0600) outside the repository on the runner's computer | runner | itself, after 60 days |
| `PURSER_RELAY_KEY_FILE` | Where the runner keeps its own Ed25519 key for the syncs to the relay and its answers about card charges (`src/relay/runnerKey.ts`); not set: the relay token alone signs them; set: this key alone, once the relay holds it | a file (0600) outside the repository on the runner's computer | the runner, by itself | 7 days (`PURSER_RELAY_ROTATE_DAYS`, 1 to 90): replaced by itself |
| `KIT11_LOCAL_RELAY_TOKEN` | The bearer of a relay run on this computer | runner environment | maintainer | per run |
| `KIT11_RUN_TOKEN` | Ties one run's processes together | made per run | the run | one run |
| `KIT11_TASK_TOKEN` | A task token (`ptask_…`) the autopilot pays on, inside one passkey-signed task mandate; only its SHA-256 is stored (src/policy/taskTokens.ts) | runner environment | the CFO, by issuing it | at most 24 h, never past the mandate |
| `KIT11_AGENT_KEY` | The agent principal's key (MCP), from `npm run principals -- rotate` | runner environment | maintainer | 90 days, by rotate |
| `KIT11_KEYS_DIR` | Directory of the runner's key files (wallets on testnet, ICC keys), mode 0600 | owner's disk | maintainer | per key, 1 year |
| `KIT11_KEYS_ROOT` | Root of the key directories the CLI checks | owner's disk | maintainer | as `KIT11_KEYS_DIR` |
| `PURSER_TRANSPARENCY_KEY` | The Purser transparency key (ECDSA P-256, PEM) that signs the statements `npm run transparency -- publish` logs in Sigstore's Rekor (src/transparency/transparency.ts, docs/transparency/); its public half is `docs/transparency/purser-transparency.pub`, and the CLI refuses a key that does not match it. Never printed, never in a record | owner's environment, per run; GitHub environment secret of `code-transparency` | maintainer | 1 year; rotated with `npm run transparency -- keygen --out <file> --replace`, which keeps the old public key under `docs/transparency/retired/purser-transparency-<day>.pub`: it verifies only the entries the log integrated before that day (`purserKeyFor`, `test/transparency-rotation.test.ts`) |
| `PURSER_TRANSPARENCY_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 (the CLI refuses anything else); on the owner's machine `purser-transparency.key.pem` beside the other key files | owner's disk | maintainer | as `PURSER_TRANSPARENCY_KEY` |
| `PURSER_CHECKPOINT_KEY_FILE` | Path of the runner's audit checkpoint key: an Ed25519 private key (PKCS#8 PEM) that signs each checkpoint beside its ML-DSA key (`src/audit/checkpointer.ts`; `PURSER_CHECKPOINT_PQ_KEY_FILE`, below); mode 0600 (a file others can read is refused). Unset with `PURSER_CHECKPOINT_KEY` too: checkpoints off, and the runner's health shows `crypto_posture` degraded and its start warns | owner's disk | maintainer | the runner itself, after 335 days (`src/audit/checkpointRotation.ts`); at once on suspicion by `npm run verify-audit -- rotate --new-key <pem file>` |
| `PURSER_CHECKPOINT_PQ_KEY_FILE` | Path of that key's other half (since 25 Dec): 32 random bytes of its own, from which the ML-DSA key is made, sharing nothing with the Ed25519 key (`src/audit/pqSeed.ts`); mode 0600. `npm run verify-audit -- keygen` makes both files; keep them, and their copies, in two places. Unset: the ML-DSA key is derived from the Ed25519 one, as before. A chain that has an own ML-DSA key signs nothing without it | owner's disk | maintainer | with `PURSER_CHECKPOINT_KEY_FILE`, by `rotate --new-key <pem file> --new-pq-key <seed file>` |
| `PURSER_CHECKPOINT_PQ_KEY` | The text of that file in the environment, read when `PURSER_CHECKPOINT_PQ_KEY_FILE` is not set; the file is preferred. Never printed, never in the ledger | runner environment | maintainer | as `PURSER_CHECKPOINT_PQ_KEY_FILE` |
| `PURSER_CHECKPOINT_KEY` | The same checkpoint key as PEM text in the environment, read when `PURSER_CHECKPOINT_KEY_FILE` is not set; the file is preferred. Never printed, never in the ledger | runner environment | maintainer | as `PURSER_CHECKPOINT_KEY_FILE` |
| `PURSER_ENROLMENT_SEAL_KEY` | HMAC-SHA256 key (at least 32 characters) of the passkey enrolment seal (`src/passkey/seal.ts`): a passkey row the ceremony did not seal approves nothing. Unset: the runner's commands that load it use `passkey-seal.key` in `KIT11_KEYS_DIR` (mode 0600, made on first use; `src/passkey/sealKeyFile.ts`); a process that loads neither has sealing off, and its health shows `crypto_posture` degraded | runner environment, or the key file | maintainer | 1 year; a new key leaves every passkey unsealed until it is sealed again (`npm run passkey -- seal`, after comparing its fingerprint) |
| `PURSER_CODE_TRANSPARENCY_KEY` | The code transparency key (Ed25519, PEM; since 4 Dec): signs each deploy's code manifest, with the ML-DSA-65 key derived from its own seed under its own HKDF label (`purser/code-manifest/ml-dsa-65/v1`). Made at random once by `npm run go-live:keys` (ops/go-live step 1; `npm run code-transparency -- keygen` only to rotate it), never derived from another key, and refused when it is the same key as another Purser key's variable; its public halves are `docs/transparency/code/purser-code-transparency.pub.json`, pinned by every client ([code-transparency.md](code-transparency.md)). Never printed, never in a record | owner's environment, per deploy; CI: GitHub environment secret of `code-transparency` | maintainer | 1 year; rotated with `npm run code-transparency -- keygen --out <file> --replace`, then every client's pinned key updated before the next deploy |
| `PURSER_CODE_TRANSPARENCY_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 (refused otherwise) | owner's disk | maintainer | as `PURSER_CODE_TRANSPARENCY_KEY` |
| `PURSER_TRANSPARENCY_HYBRID_KEY` | The hybrid transparency key (Ed25519, PKCS#8 PEM; since 4 Dec): with its ML-DSA-87 half derived from its seed under its own HKDF label, signs each transparency statement beside the Rekor entry (`src/transparency/hybridCosign.ts`); its public halves are committed and pinned by verifiers. Never in the repository, a record or a log line | owner's environment, or the file below | maintainer | yearly, or at once if exposed: new public halves committed |
| `PURSER_TRANSPARENCY_HYBRID_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 | owner's disk | maintainer | as `PURSER_TRANSPARENCY_HYBRID_KEY` |
| `PURSER_HEAD_LOG_KEY` | The head log key (Ed25519, PEM; since 4 Dec): signs the checkpoints of Purser's checkpoint-head log, so a witness (`witness-server/`) cosigns only that log's (`src/witness/keys.ts`, `src/witness/publish.ts`). Its public half, a C2SP vkey, is public and pinned by the witness. Never in the repository, a record or a log line | owner's environment, or the file below | maintainer | yearly, or at once if exposed: a new vkey for the witness and verifiers |
| `PURSER_HEAD_LOG_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 | owner's disk | maintainer | as `PURSER_HEAD_LOG_KEY` |
| `PURSER_HEAD_LOG_PQ_KEY` | The head log's second key (since 25 Dec): 32 random bytes of its own, from which its ML-DSA-87 key is made, sharing nothing with `PURSER_HEAD_LOG_KEY` (`npm run witness -- log-pq-key --out <file>`). Once one head carries both signatures, the publisher makes none with one | owner's environment, or the file below | maintainer | with `PURSER_HEAD_LOG_KEY` |
| `PURSER_HEAD_LOG_PQ_KEY_FILE` | Path of the file holding that key, instead of the variable: outside the repository, mode 0600 | owner's disk | maintainer | as `PURSER_HEAD_LOG_PQ_KEY` |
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
| `AI_FINDINGS_KEY` | Seals what the AI reviews and the red team find on its way from one workflow job to the next (`scripts/sealed-findings.mjs`): a run's files can be downloaded by anyone who can read the repository, so a finding leaves the job sealed | GitHub secret | maintainer | 1 year; at once if exposed (make a new random value, nothing sealed with the old one is kept) |
| `CLOUDFLARE_ACCOUNT_ID` | Not a secret, kept as one: which Cloudflare account the deploy and the daily comparison ask | GitHub environment secrets; owner's environment | maintainer | not applicable |
| `WORKSTATION_SIGNING_KEY` | Signs the Purser OS Workstation image a laptop accepts (sigstore, `appliance/INSTALL.md`, W1); its public half is `appliance/workstation/keys/image-signing.pub`. Reaches two steps of workstation-image.yml's publish job alone | GitHub environment secret (`workstation-signing`, `main` only); owner's offline copy | maintainer | at once if exposed: a new public half ships in the next image first |
| `WORKSTATION_SIGNING_PASSPHRASE` | Opens that key | GitHub environment secret (`workstation-signing`); owner's offline copy | maintainer | with the key |
| `PQ_RELEASE_SIGNING_KEY` | The release signing key (SLH-DSA, since 4 Dec): signs a release's SHA256SUMS (`scripts/pq-release-sign.ts`); its public key is `docs/security/pq-release-key.pub`. Read from the environment or a file named on the command line, never from the command line itself, and never printed | owner's environment, at release time; GitHub secret (release.yml) | maintainer | at once if exposed, or when the owner retires it: a new public key committed |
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
| `PURSER_CHECK_KEY_A` | The admin key of the first throwaway sandbox company of a tenant check (`npm run cloud:tenant-check`); never printed | the shell of that one run | maintainer | a day; the company is closed after the check |
| `PURSER_CHECK_KEY_B` | The same of the second company | the shell of that one run | maintainer | a day; the company is closed after the check |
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

## When each was last set

One row per secret of the inventory, with the day its present value was set; never the value, nor a part of it. The
company desk ([company-desk.md](../growth/company-desk.md)) counts each key's crypto-period from this day and says 30 days
ahead that it is time. Change the date with every rotation.

| Name | Set on |
|---|---|
| *none yet* | |
