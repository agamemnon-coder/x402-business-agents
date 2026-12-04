<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Data classification and protection levels

**Every table Purser creates, by protection level, with the requirements each level carries and where they apply.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![274 tables, each once, by protection level](https://img.shields.io/badge/tables-274_%C2%B7_each_once%2C_by_level-5996f9?style=flat-square&labelColor=1f2937)](#inventory)&nbsp;[![Secret: 25 tables](https://img.shields.io/badge/Secret-25_tables-f43f5e?style=flat-square&labelColor=1f2937)](#secret)&nbsp;[![Restricted: 163 tables](https://img.shields.io/badge/Restricted-163_tables-f59e0b?style=flat-square&labelColor=1f2937)](#restricted)&nbsp;[![Internal: 86 tables](https://img.shields.io/badge/Internal-86_tables-0ea5e9?style=flat-square&labelColor=1f2937)](#internal)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../../README.md#built-with)

[Levels](#levels-and-their-requirements) · [Secret](#secret) · [Restricted](#restricted) · [Internal](#internal) · [Public](#public) · [Inventory](#inventory) · [Key management](key-management.md)

</div>

Every table Purser creates, by protection level, with the requirements each level carries and where the architecture applies them. ASVS 4.0.3 V1.8.2 (`docs/security/asvs-l2.md`); V1.8.1 lists the assets. Written on 20 November 2026 by Claude (an AI model) for the maintainer. `test/data-classification.test.ts` reads every `CREATE TABLE` in the D1 migrations, the runner's schema and the Workers' and runner's code, and fails when a table has no row here, when a column that holds personal or financial data or a credential is not named in its row, or when such a table is rated below Restricted. Purser moves test money only; the requirements are written for real data, and where one is not met yet it says so and names the open ASVS row.

## Levels and their requirements

```mermaid
%%{init: {"themeVariables": {"pie1": "#f59e0b", "pie2": "#0ea5e9", "pie3": "#f43f5e"}}}%%
pie showData
  title The tables by protection level
  "Restricted" : 163
  "Internal" : 86
  "Secret" : 25
```

<sub>Record: [the inventory below](data-classification.md#inventory), counted by `test/docs-charts.test.ts`: 274 tables, each named once; Restricted 163, Internal 86, Secret 25; none Public.</sub>

### Secret

Credentials and keys, or what would let someone act as a person, a key or Purser: hashes of keys and tokens, sealed partner tokens, webhook signing secrets, alert targets (a webhook URL is a credential), push subscription keys.

- **Encryption**: never stored in the clear. A bearer secret is stored as its SHA-256 only (`cloud/src/auth.ts`); a token Purser must use again is sealed with AES-256-GCM, bound to its company, provider and field (`cloud/src/sealed.ts`); since 30 November so are the webhook signing secret, the alert targets and the chat hooks' URLs, bound to their table, column, company and row (`cloud/src/sealedFields.ts`; rows written before are sealed by the daily job, and without the key none is stored). Exception: an OIDC sign-in's nonce and PKCE verifier, plain for their ten minutes (`oidc_states`). TLS in transit.
- **Integrity**: written only by the code that issues it; a key's scope and expiry cannot grow (`cloud/src/auth.ts` `newApiKey`).
- **Retention**: until revoked or expired, then the hash and dates stay for the audit trail; sealed tokens are deleted with the connection or the company.
- **Access**: never returned by any API, never exported (`withoutSecret`, `cloud/src/exports.ts`), shown once at creation; alert targets shown masked.
- **Logging**: never logged; a field named like a secret is dropped (`src/lib/securityEvents.ts` `cleanDetail`). Each creation, use failure and revoke is a security event.
- **Export**: never.

### Restricted

Personal data (people, payees, addresses, networks, browsers) and financial data (invoices, payments, bank details, the books, documents, mail, cards, balances).

- **Encryption**: TLS in transit; at rest by the platform (D1, R2, Durable Objects: Cloudflare's encryption at rest), the runner's SQLite on the owner's disk (ASVS V6.1.1, V6.1.3: an encrypted volume or SQLCipher is open). IBANs on the runner are kept as their last four and SHA-256 where the full number is not needed (`beneficiaries`).
- **Integrity**: the ledger and the audit log are hash chains checked on every push (`cloud/src/sync.ts`); invoices, suppliers, payments and transactions are versioned, every earlier version kept (`object_history`); a payment's terms are signed by the CFO's passkey.
- **Retention**: the books seven years (Article 52 AWR), then purged with the company (`cloud/src/privacy.ts`); a person's personal data erased on request (`POST /v1/users/{id}/erase`); security logs a year; sessions a day past expiry.
- **Access**: one company only (every query scoped by `tenant_id`, `cloud/src/tenant.ts`), by role and scope; approving needs the CFO's passkey.
- **Logging**: each read through the API is a `data.access` security event and each export a `data.export` one (ASVS V8.3.5); never the data itself in a log.
- **Export**: by the company's owners only, as a staged export with single-use links (`cloud/src/exports.ts`).

### Internal

Operational data with no personal or financial content: counters, quotas, locks, caches of public reference data, metrics, the hands-on demo's made-up companies' switches and tallies.

- **Encryption**: TLS in transit; platform encryption at rest.
- **Integrity**: written by the code only; no API writes it but the admin's audited switches.
- **Retention**: pruned on the scheduled job (rate windows a day, counts and metrics as their modules say).
- **Access**: the platform admin and the code; aggregate counts on health pages.
- **Logging**: changes by the admin are security events (`admin.action`).
- **Export**: aggregate figures only.

### Public

Published on purpose: the demo company's made-up month, the site's status page, public keys. No table holds only public data; public figures are computed from Internal tables.

- **Encryption**: TLS in transit. **Integrity**: from the code and its records. **Retention**: as published. **Access**: anyone. **Logging**: request logs. **Export**: anyone.

## Inventory

Each table once. Columns: those that hold personal or financial data or a credential (named by the test's rules); "none" when a table has none.

| Tables | Level | Personal, financial or credential columns | What and where |
|---|---|---|---|
| `api_keys`, `enrolments`, `oauth_connections`, `oauth_states`, `oauth_codes`, `oauth_consents`, `webhooks` | Secret | `access_sealed`, `account_ref`, `code_sha256`, `name`, `redirect_uri`, `refresh_sealed`, `secret`, `secret_sha256`, `token_sha256`, `url`, `verifier_sealed` | Credentials of the cloud: key and enrolment hashes, sealed partner tokens, OAuth codes and states, the webhook signing secret (sealed); D1 (cloud) |
| `agent_tokens` | Secret | `card_id`, `token_sha256` | The agents' payment tokens: each token's SHA-256 only (never the token), its mandate and status (src/policy/agentTokenStore.ts); runner SQLite |
| `task_tokens` | Secret | `token_sha256` | Task tokens: one agent, one task mandate, at most 24 hours; each token's SHA-256 only (never the token), its mandate, status and expiry (src/policy/taskTokens.ts); runner SQLite, and a Cloud company's engine SQLite (its Durable Object) once a token is checked there |
| `chat_hooks` | Secret | `url` | Slack and Teams incoming-webhook URLs, one per company and product (a webhook URL is a credential; only its host is ever shown; sealed at rest); D1 (cloud) |
| `books_connections`, `oidc_states` | Secret | `access_sealed`, `account_ref`, `refresh_sealed` | Accounting connections' sealed OAuth tokens (Xero, QuickBooks, Exact) and OIDC sign-in states (state hash, nonce, PKCE verifier, browser hash); D1 (cloud) |
| `try_companies`, `try_salts`, `ts_worlds` | Secret | `addr`, `balance`, `ip`, `salt`, `token_hash`, `visitor_sha256` | The hands-on demo's visitor-token hashes and the day's address salt; D1 (purser-try); relay DO |
| `principals`, `passkey_enrolments` | Secret | `code_sha256`, `key_sha256` | The runner's principals (key hashes) and passkey enrolment codes; runner SQLite |
| `principal_identity_keys`, `agent_identity_nonces` | Internal |  | The agents' signing keys, public halves only (never a private key), current or retired, and the nonces of signed agent requests seen in the last ten minutes, by key id (src/policy/agentIdentity.ts, docs/security/agent-identity.md); runner SQLite |
| `audit_blob_keys`, `audit_blobs` | Secret | `key`, `sealed` | Since 2 December: an agent's own words and a person's own message from new audit rows, sealed (AES-256-GCM) beside the hash chain, and the keys that open them, a key per record or per subject; erasing destroys the key and the blob (docs/privacy/crypto-shredding.md); runner SQLite, engine DO |
| `push_subs` | Secret | `auth`, `endpoint`, `p256dh` | Web push subscriptions (endpoint and its keys); relay DO |
| `alert_targets` | Secret | `target` | Alert targets: phone numbers, e-mail addresses and Slack or Teams webhook URLs (a webhook URL is a credential; shown masked; sealed at rest); D1 (cloud) |
| `users`, `users_with_clerk`, `credentials`, `sessions`, `challenges`, `tenants`, `awx_accounts`, `security_settings` | Restricted | `account_id`, `business_name`, `display_name`, `email`, `ip`, `name`, `user_agent` | People and their access: names, e-mail, roles, passkeys' public keys, sessions, sign-in challenges (`users_with_clerk`: users copied once by cloud/migrations/0017_ap_clerk.sql to widen the role, then renamed back to `users`); D1 (cloud), relay DO |
| `identity_links`, `recovery_requests`, `engine_passkey_trust`, `books_pushes` | Restricted | `email`, `subject` | A person's linked Google, Microsoft or Apple account (provider subject and e-mail), owner recoveries two admins approved, the engine's trust in each approval passkey (cooling-off), and which invoices were pushed to the accounting system; D1 (cloud), engine DO |
| `security_log`, `security_events`, `sec_log`, `sec_counts`, `erasures` | Restricted | `ip`, `subject` | Security logs and events: who, the network, the route; D1 (cloud), relay DO |
| `hits`, `try_hits`, `ts_hits` | Restricted | `ip` | Addresses seen by the demo and the relay, cut or kept for limits; relay DO |
| `passkeys`, `passkey_pending`, `passkey_assertions`, `passkey_failures`, `passkey_seals`, `security_keys`, `security_key_assertions`, `security_key_windows`, `cosignatures`, `second_factors`, `approvals`, `engine_passkey_people`, `customer_passkeys`, `mandate_confirmations`, `cred_counters`, `session_challenges`, `ts_creds` | Restricted | `approver`, `note`, `person` | The runner's passkeys, their enrolment seals (an HMAC per passkey), security keys and their signed approvals; runner SQLite, engine DO, relay DO |
| `confirmation_channels` | Internal |  | Which second channels the runner confirms approvals on (`slack`, `teams`; never a URL), recorded when the relay starts (src/policy/confirmationGate.ts); runner SQLite |
| `invoices`, `vendors`, `payments`, `transactions`, `object_history`, `ledger_entries`, `ledger_lines`, `ledger_locks`, `audit_rows`, `audit_log`, `stock_items`, `stock_moves` | Restricted | `account`, `amount`, `beneficiary_id`, `bic`, `body_json`, `credit_cents`, `debit_cents`, `description`, `entry_json`, `iban_sha256`, `memo`, `name`, `party`, `payload_json`, `subject`, `total`, `value_delta_cents`, `vat_cents`, `vendor` | The books: invoices, suppliers, payments, transactions, the ledger, audit chains and their history; D1 (cloud), runner SQLite, engine DO |
| `documents`, `inbound_mail`, `cloud_blobs`, `cloud_blob_parts`, `do_doc_chunks`, `exports`, `export_links_used`, `ap_documents`, `autopilot_files` | Restricted | `data`, `filename`, `name`, `note` | Documents and mail: invoice files, their bytes, inbound e-mail, exports; D1 + R2 (cloud), engine DO, runner |
| `ap_invoices`, `ap_codings`, `ap_scan_readings`, `ap_duplicate_clearances`, `ap_sink_events` | Restricted | `bic`, `iban_last4`, `note`, `subtotal`, `tax`, `total`, `transcription`, `vendor` | Accounts payable: readings, codings, findings, duplicates; runner SQLite, engine DO |
| `beneficiaries`, `payee_adds`, `payee_changes`, `payee_name_checks` | Restricted | `beneficiary_id`, `bic`, `iban`, `iban_last4`, `iban_sha256`, `name`, `new_bic`, `new_iban`, `resolved_name`, `vendor` | Payees and bank details (IBAN, BIC, names) and their checks; runner SQLite, engine DO |
| `proposals`, `executions`, `batch_lines`, `transfers`, `fx_quotes`, `fx_conversions`, `platform_fees`, `holds`, `payout_reservations`, `velocity_events`, `obligations`, `money_steps`, `awx_batches`, `awx_payouts_v2`, `awx_fx_notes`, `awx_payout_notes`, `awx_notes`, `airwallex_events`, `receipts`, `receivables`, `refunds`, `sweeps` | Restricted | `amount`, `amount_cents`, `applied_cents`, `buy_amount`, `cents`, `customer`, `global_account_id`, `name`, `note`, `paid_cents`, `payer`, `sell_amount`, `terms_json`, `to_address` | Payments in flight: proposals, executions, transfers, FX, fees, holds, reservations; runner SQLite, engine DO, relay DO |
| `idempotency_keys` | Restricted | `body` | Idempotency-Key on the engine's money routes (pay, batch, deposit): per company and key for 24 hours, the request's fingerprint (SHA-256 of method, path and body) and the first answer replayed (status, content type, body), removed by the daily job (cloud/src/idempotency.ts, migration 0016); D1 (cloud) |
| `invoice_work` | Restricted | `text` | The AP clerk's work on a held invoice: a note, a supplier call-back asked for or recorded as made on a number already on file; who and when, never a phone number and never an approval (cloud/src/apWork.ts, migration 0017); D1 (cloud) |
| `erp_master_bills` | Restricted |  | ERP is the master (Moneybird): each bill the ERP approved, by connector and ERP id, with its invoice number, the bill's hash, the proposal, the transfer and the payment written back to the ERP, and why one was refused (src/erp/master.ts); runner SQLite |
| `evidence_sinks` | Secret | `endpoint` | The company's external evidence sink: an S3-compatible bucket outside Purser's account, its access key id, and its secret access key and the objects' signing secret sealed in `credential`; how far its chain of objects has come (cloud/src/evidenceSink.ts, migration 0018); D1 (cloud) |
| `evidence_outbox`, `evidence_cursors` | Internal |  | What waits to go to the evidence sink (the engine's signed audit checkpoints: numbers, hashes, signatures) and how far each outside copy has come (a rowid per destination); D1 (cloud) |
| `ar_invoices`, `ar_payments`, `ar_review`, `ar_dunning` | Restricted | `amount_cents`, `applied_cents`, `contact_email`, `customer`, `draft`, `link_url`, `net_cents`, `paid_cents`, `payer`, `reference`, `suspense_cents`, `written_off_cents` | Receivables (src/receivables/ar.ts): invoices to customers with their payment links, the payments matched to them, the review queue and the reminder drafts (never sent by Purser); the contact address is for the drafts only and never logged; runner SQLite, engine DO |
| `cards`, `card_transactions`, `agent_cards`, `card_actions`, `card_reads`, `card_edge_runs`, `task_cards`, `external_agents`, `agent_token_uses` | Restricted | `amount_cents`, `body_json`, `card_id`, `cardholder_id`, `display_name`, `last4`, `merchant`, `monthly_cents`, `nickname`, `per_tx_cents` | Agent cards and their transactions, and the uses of the agents' payment tokens; runner SQLite, D1 (cloud) |
| `sales`, `sale_settlements`, `sale_settlements_v2`, `upstream_purchases`, `x402_payments`, `mandates`, `airi_purchases`, `icc_purchases`, `clearing_ops` | Restricted | `amount`, `body_json`, `budget_cents`, `cap_cents`, `cents`, `description`, `party`, `payer`, `price_cents`, `terms_json` | Sales, purchases and mandates of agents (x402, AIRI, ICC); runner SQLite, relay DO |
| `metal_accounts`, `chain_credits`, `quarantines`, `tokenize_txs` | Restricted | `address`, `amount_base_units`, `amount_units`, `from_addr`, `from_address`, `raw`, `to_address` | On-chain money (testnet): wallets, credits, quarantines, tokenisation; runner SQLite |
| `erp_sync`, `t0_postings`, `t0_records`, `t0_payment_bookings`, `controller_proposals` | Restricted | none | Accounting and ERP sync (records sent out; each payment's T:0 entry); runner SQLite |
| `pilot_requests`, `pilot_idem` | Restricted | `email`, `message`, `name` | Pilot requests from /business: name, company, work e-mail, an optional message and the time, kept 12 months; and, for ten minutes, each request's key against duplicates (src/business/pilotRequest.ts, worker/src/pilotDesk.ts); relay DO |
| `disputes`, `dispute_decisions`, `try_feedback` | Restricted | `customer`, `note` | Disputes (customer claims and evidence) and the demo visitors' free-text feedback; runner SQLite |
| `agent_messages`, `world_events` | Restricted | `payload_json`, `text` | Agent messages and world events (may quote invoice data); runner SQLite |
| `inbox`, `hooks`, `ar_cache` | Restricted | `body`, `message` | Relay inbox, webhook bodies and the Airwallex read cache (balances); relay DO |
| `do_state`, `balance_snapshots`, `autopilot_runs`, `runner_health`, `alert_deliveries` | Restricted | `target_mask` | The engine's state and the runner's snapshots and settings (may hold balances and policy); engine DO, D1 (cloud), runner SQLite |
| `authority_maps` | Restricted | `body_json` | The runner's authority map as last pushed, one row per company: per agent what it may pay, its limits, payee kinds and what needs the CFO, an outside agent's display name (cloud/src/authorityMap.ts); D1 (cloud) |
| `compliance_summaries` | Restricted | `body_json` | The runner's compliance evidence in short as last pushed, one row per company: counts per framework and control and the control map's gaps, no audit row, subject or payload (cloud/src/compliance.ts); D1 (cloud) |
| `money_loops` | Restricted | `body_json` | The runner's money loop in short as last pushed, one row per company: cash, the forecast, FX and the receivables by invoice number and amount, no customer, contact or payer name and no reminder text (cloud/src/moneyLoop.ts); D1 (cloud) |
| `engine_audit_checkpoints`, `engine_checkpoint_anchors` | Internal |  | Signed audit checkpoints of a company's engine and its money rows' signed intents, and the latest checkpoint's number and id kept apart from them (30 Nov): row counts, hashes, public keys and signatures, no amount and no name; engine DO, D1 (cloud) |
| `engine_checkpoint_resets`, `engine_checkpoint_keys` | Internal |  | Each start afresh of a company engine's checkpoints (when, why, how many were stored, the key id, when the owners were told) and the public keys that sign its checkpoints (security review, 30 Nov): no amount and no name; D1 (cloud) |
| `target_activations`, `engine_placements`, `engine_confirmations`, `engine_held_for_pay`, `do_resume` | Internal |  | When a new alert target, webhook or chat hook starts to hear and who confirmed it (ids of the target and the people only, never the target itself); where each company's engine object lives (eu or global); whether an approval's confirmation reached an alert target (a proposal id, a state and a reason in words, never a target) (security review, 30 Nov); which approvals the hands-on demo holds for its Pay step, and when the engine object's resume of an interrupted payment is due (a proposal id, a key and a time only) (open item A, 2 Dec); D1 (cloud), engine DO |
| `rate_hits`, `daily_counts`, `engine_companies`, `storage_use`, `push_log`, `push_told`, `ar_calls`, `ar_minute`, `awx_fx_calls`, `mi_calls`, `alta_tx_calls`, `awx_act_spend`, `awx_events`, `awx_routes`, `status_checks`, `locks`, `autopilot_lease`, `autopilot_items`, `autopilot_state`, `agent_claims`, `agent_cursors`, `tokenize_state`, `settings`, `kv`, `cloud_feed_sent` | Internal | `cents`, `endpoint`, `target` | Counters, quotas and limits: no personal data; D1, DO, runner SQLite |
| `awx_fx_cache`, `mi_cache`, `alta_tx_cache`, `finality_certificates`, `finality_evidence`, `finality_pending`, `tap_agents`, `tap_nonces`, `tap_rail_nonces` | Internal | `body` | Public reference data cached: FX rates, chain reads, finality, TAP keys and nonces; relay DO, runner SQLite |
| `policy_versions`, `config_snapshots` | Internal | none | Policy and configuration snapshots (no personal data); runner SQLite |
| `company_key` | Internal | none | The company's own random key, one row made with the ledger and never changed; a supplier payout's request id is derived from it (src/payouts/requestId.ts). Not a credential: it signs and unlocks nothing; runner SQLite, engine DO |
| `mcp_firewall_calls` | Restricted | `arguments_json` | A money or payee call the MCP approval firewall held (src/mcpFirewall/firewall.ts): the tool, its full arguments (amounts, payee and account details), their hash and the derived idempotency key, tied to the proposal the CFO signs; runner SQLite, kept with the proposal |
| `pis_payments` | Restricted | `sca_redirect` | An open-banking payment initiation's state (planned, stand-in only: src/openBanking/pis.ts): the derived request id, the proposal, the provider's payment id and status, and the bank's SCA redirect; runner SQLite, kept with the proposal |
| `bank_files` | Restricted | `xml` | The bank file rail's SEPA credit transfer file (pain.001.001.09, src/payouts/bankFile.ts) an approved bank file payment was executed as: the debtor's and the creditor's names and full IBANs in the XML, its hash and the exact terms' hash; runner SQLite, kept with the proposal |
| `bank_statements`, `bank_statement_entries` | Restricted | `iban_last4`, `amount_cents`, `expected_amount_cents`, `remittance` | camt.053 reconciliation (src/payouts/statementRecon.ts): a bank statement imported (its hash, message id, the own account's last four, who imported it: a user or key id) and each of its lines matched to a bank file payout or flagged (the EndToEndId, the amount booked and the amount signed, the counterparty's last four, the remittance text as the bank gave it, the outcome); no full IBAN; runner SQLite, engine DO, kept with the books |
| `card_designs` | Internal | `logo` | A company's card design for its agents' cards: colour, initials, preset per agent and an optional small raster logo (no personal data, no card numbers, nothing that moves money); written by an owner or admin, purged with a closed company; D1 (cloud) |
| `try_metrics`, `try_model`, `try_resv`, `try_spend`, `try_stage`, `try_status`, `try_switches`, `try_tally`, `try_admin_log`, `ts_spend`, `ts_talk`, `ts_chain`, `ts_policy`, `ts_proposals`, `ts_agent_runs`, `ts_tricks` | Internal | `amount`, `data` | The hands-on demo's metrics, switches, spend and stage (made-up companies, no visitor data); D1 (purser-try), relay DO |
| `ask_tally` | Internal | `n` | Ask Purser's hourly counts by kind (questions, refusals, model calls); no question, answer or address is stored; Durable Object of purser-try |
| `pq_channels` | Secret | none | Since 4 December: the post-quantum approval channel's ratchet state per session (root and chain keys of the hybrid double ratchet, src/approve/pqchannel/server.ts); runner SQLite |
| `pq_leg_wraps` | Secret | none | Since 4 December: a CFO's ML-DSA leg seed, wrapped (AES-256-GCM under a key from the authenticator's PRF, never unwrapped by Purser), with its IV (src/passkey/pqLeg.ts); runner SQLite |
| `second_channel_devices` | Secret | `person` | Since 4 December: the second-channel confirmation devices: the person, the device's public key and its web push subscription (`push_json`, endpoint and keys, a credential), sealed like a passkey (src/policy/secondChannel.ts); runner SQLite |
| `tenant_keys` | Restricted | none | Since 4 December: which customer-held key (BYOK/HYOK) protects a company's secrets: the KMS key's ARN or resource name, never key material, when it was enabled and checked, and its last error (cloud/migrations/0019_tenant_keys.sql); D1 (cloud) |
| `sync_channel_keys`, `sync_channel_nonces`, `sync_channel_settings` | Restricted | none | Since 4 December: the runner's post-quantum sync proof (cloud/src/syncChannel.ts, cloud/migrations/0020_sync_channel.sql): a runner's public keys pinned to a sync API key, each proof's single-use nonce until it expires, and whether the company requires the proof; public keys and random values only, never a secret; D1 (cloud) |
| `payee_cooling` | Restricted | `beneficiary_id`, `bic`, `vendor` | Since 4 December: a payee whose bank details changed, cooling off before it can be paid: the supplier, the new and old beneficiary, the account's SHA-256 and last four digits, the BIC, and the micro-deposit check (its code's SHA-256 only) (src/policy/payeeCooling.ts); runner SQLite |
| `second_channel_challenges`, `second_channel_confirmations` | Restricted | `person` | Since 4 December: the second-channel confirmation of a payment's exact terms: the nonce, the terms' SHA-256, who confirmed and their signed assertion (src/policy/secondChannel.ts); runner SQLite |
| `ap2_issuer_keys`, `ap2_attestations`, `ap2_mandate_chains` | Restricted | none | Since 4 December: AP2 mandates: the issuer's public keys, signed agent attestations and each payment's mandate chain (intent, cart and payment mandates, with amounts and payees) (src/ap2/ledger.ts); runner SQLite |
| `fraud_intel_checks` | Restricted | none | Since 4 December: each shared fraud-intelligence check of a payment: the terms' SHA-256, the outcome and its detail (blinded identifiers' tags, never an IBAN in the clear) (src/fraudintel/ledger.ts); runner SQLite |
| `ai_provenance` | Restricted | none | Since 4 December: the hash-chained record of each AI step on an invoice (the invoice id, the step, agent, model and template, the input's and output's SHA-256 and the record) (src/provenance/aiRecords.ts); runner SQLite |
| `keylog_entries`, `keylog_heads`, `keylog_anchors`, `key_rotation_log`, `key_rotation_heads`, `key_rotation_witness` | Restricted | `entry_json`, `note` | Since 4 December: the key transparency logs: each enrolment, replacement and revocation of a key (who, which public key, when), their signed heads and witnesses, and where a head is anchored (src/keylog/, src/crypto/rotation/log.ts, cloud/src/keylog/); runner SQLite and D1 (cloud) |
| `rotation_keys`, `rotations` | Restricted | none | Since 4 December: the rotation engine's keys, public descriptors only (never a private key), their generations and status, and each rotation with its proofs (src/crypto/rotation/engine.ts); runner SQLite |
| `pq_legs`, `pq_leg_windows`, `pq_leg_assertions`, `pq_leg_attestations`, `pq_policy`, `app_enclave_legs` | Internal | `description` | Since 4 December: the CFO's post-quantum signing legs: public keys, enrolment windows, verified assertions over terms' SHA-256, attestation chains and statuses, the leg policy, and App Attest legs (public key and receipt) (src/passkey/pqLeg.ts, pqSecurityKeyLeg.ts, pqLegGuard.ts, appEnclaveCheck.ts); runner SQLite |
| `principal_identity_pq`, `principal_identity_revoked`, `agent_identity_settings` | Internal | `name` | Since 4 December: the agents' post-quantum identity keys, public halves only, their revocations and the identity settings (src/policy/agentIdentity.ts); runner SQLite |
| `notary_policy_links`, `notary_urls`, `notary_cosignatures`, `notary_partner_cosignatures` | Internal | `name`, `url` | Since 4 December: the approval notaries: the policy each adopted, their URLs, and each co-signature over a payment's terms' SHA-256 (src/notary/guard.ts); runner SQLite |
| `measured_engine_challenges`, `measured_engine_releases`, `measured_engine_state` | Internal | `name` | Since 4 December: the measured-engine release: nonces issued over terms' SHA-256, each release (platform, measurement, key fingerprint, manifest commit) and the TCB high-water mark (src/policy/measuredEngine.ts, measuredEngineRelease.ts); runner SQLite |
| `secure_time_readings` | Internal | none | Since 4 December: the secure clock's readings: the agreed time interval, which sources agreed or were outvoted, and the signed bundle (src/time/secureClock.ts); runner SQLite |
