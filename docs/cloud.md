<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser Cloud

**One JSON API and console for a company's invoices, suppliers, payments, ledger and audit log; for pilots, on test money, with no real-money rail.**

[![Purser Cloud: for pilots, on test money](https://img.shields.io/badge/Purser_Cloud-for_pilots%2C_on_test_money-007f78?style=flat-square&labelColor=0b1c2c)](https://app.purseragent.com)&nbsp;[![Runs on: Cloudflare Workers, D1, Durable Objects](https://img.shields.io/badge/runs_on-Workers_%C2%B7_D1_%C2%B7_Durable_Objects-007f78?style=flat-square&labelColor=0b1c2c)](#how-it-fits)&nbsp;[![API: OpenAPI at /v1/openapi.json](https://img.shields.io/badge/API-OpenAPI_%2Fv1%2Fopenapi.json-007f78?style=flat-square&labelColor=0b1c2c)](#the-api)&nbsp;[![Sign-in: passkeys, no passwords](https://img.shields.io/badge/sign--in-passkeys%2C_no_passwords-007f78?style=flat-square&labelColor=0b1c2c)](#the-console)&nbsp;[![Real money: not ready](https://img.shields.io/badge/real_money-not_ready-46596a?style=flat-square&labelColor=0b1c2c)](go-live.md)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#not-done-yet)

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)

[How it fits](#how-it-fits) · [The API](#the-api) · [Endpoints](#endpoints) · [The console](#the-console) · [Hands-on](#the-hands-on-deployment) · [Privacy](#privacy-and-retention) · [Going live](#going-live-what-max-does) · [Not done yet](#not-done-yet) · [Agents' cards](#the-agents-live-sandbox-cards-agents-tab)

</div>

One place for everything a company's finance runs on: supplier invoices and their documents, suppliers, payments, the
ledger, its reports and the audit log. The company's apps, its accountant and its ERP read it through one JSON API, so
nobody exports a CSV. Design: [the spec](archive/superpowers/specs/2026-11-08-backend-design.md). **Purser Cloud runs at
app.purseragent.com for pilots, on test money, with no real-money rail. Its hands-on demo runs at purser-try.max-31b.workers.dev/try: test companies, test money on a simulated bank. No customer uses it yet. Not ready for real money: test money only.** What is missing
before real money: [go-live.md](go-live.md).

## How it fits

```mermaid
flowchart LR
  subgraph PC["Purser Cloud (Worker)"]
    D1[("D1 (EU)<br/>data, documents, e-mails")]
  end
  M["Suppliers' e-mail"] --> ER["Cloudflare<br/>Email Routing"] --> PC
  APPS["Apps, accountant,<br/>ERP connectors"] -->|"API keys / passkeys"| PC
  RN["The company's Purser runner<br/>agents, inbox, ledger; the only part<br/>that touches Airwallex and Alta (formerly Metal)"] -->|"push (POST /v1/sync)"| PC
  PC -->|"pull mail (GET /v1/mail)"| RN
```

- Purser Cloud moves no real money. Its hands-on deployment runs the engine on test money and a simulated bank. A company's real payments stay with its runner and the
  CFO's Face ID.
- Every row carries the company (`tenant_id`); routes only reach data through a tenant-scoped layer
  (`cloud/src/tenant.ts`), and a test tries every route against another company's objects.
- Pushes are idempotent. Ledger entries and audit rows are append-only and their hash chains are recomputed on
  arrival; a posted record that comes back changed is refused. Invoices, suppliers and payments keep every version.

## The API

`GET /v1/openapi.json` is the machine-readable form; the route table in `cloud/src/app.ts` is the source of both it and
the reference below (`test/cloud-docs.test.ts` fails when an endpoint is missing here).

### Conventions

- **Authentication:** `Authorization: Bearer <key or session>`. An API key (`pck_…`) carries scopes `read`, `sync`,
  `admin`, `propose` (files an invoice's payment for the CFO's approval and nothing more; `admin` covers it), never
  `approve`; a passkey session (`pcs.…`, 15 or 30 minutes idle by role, 8 hours at most; see Sessions below) carries the person's role: an owner `read` and `admin`, a CFO
  `read` and `approve`, an accountant or viewer `read`, the AP clerk (`clerk`, since 30 November) `read` and `ap`
  (uploads invoices and works the held ones: notes, call-backs; never approves, pays or changes policy, payees or alert
  targets; `admin` covers `ap`, and no key holds it). An owner also holds `approve` only in a company with no CFO who
  can sign in (since 20 November; the matrix is [security/roles.md](security/roles.md)). "Needs" below is the scope a
  route asks for.
- **The demo company's public key:** `purser-demo-api-read-only` is published on purpose, so the SDK quickstart runs as
  pasted against purser-try, the test-money deployment. It reads the demo company (made-up data) through the read API only: `GET`, the
  routes `/v1/openapi.read.json` lists, at most 30 requests a minute per address. Anything else answers 403: it never
  writes, proposes, pays, reaches the engine, the platform's routes or `/mcp` (that takes `purser-demo-read-only`).
- **Idempotency-Key:** `POST /v1/engine/invoices/{id}/pay`, `/v1/engine/batch` and `/v1/engine/deposit` take an
  optional `Idempotency-Key` header (1 to 255 printable characters, such as a UUID; the SDKs send one on every POST).
  Per company and key, for 24 hours, kept in D1 with the request's fingerprint (SHA-256 of method, path and body): the
  same key and body answers the first answer's status and body again (`Idempotent-Replayed: true`) and nothing runs
  twice; another body or route, 422; while the first still runs, 409. A 5xx or 429 is not kept: send the same key again.
- **Lists** answer `{ "items": [...], "next_cursor": "…" | null }`. Ask for the next page with `?cursor=<next_cursor>`;
  `limit` is 1 to 200 (default 50). Every list pages this way, except the engine's (`/v1/engine`): its invoices and
  archive files come whole, and its events page with `?after=<seq>` and `next`.
- **Errors** always have one shape, `{ "error": "<a sentence for a person>", "code": "<stable, for a program>", "request_id": "…" }`.
  Every answer carries `X-Request-Id` (Cloudflare's `cf-ray` when the edge sent one, else a random id), the same as the
  error's `request_id` and the request's log line. A 401 on `/v1/*` says `WWW-Authenticate: Bearer realm="purser"`; a
  405 says `Allow`:

| Status | `code` | When |
|---|---|---|
| 400 | `bad_request` | a body or filter that does not fit (the sentence says which) |
| 401 | `unauthorized` | no key or session, or one that is unknown, expired or revoked |
| 403 | `forbidden` | a key or role without the scope the route needs |
| 404 | `not_found` | no such object, also another company's object (never "exists but not yours") |
| 405 | `method_not_allowed` | the route exists with another method |
| 409 | `conflict` | a pushed record that changed after it was posted, a taken address, an erasure that is refused |
| 422 | `unprocessable` | a push that names a document the cloud does not hold, or does not balance |
| 429 | `rate_limited` | too many requests or failed sign-ins; wait a minute |
| 500 | `internal` | the sentence carries a reference to find the error in the log; nothing internal leaks |

### Endpoints

<details><summary><b>Every endpoint, with the scope it needs</b></summary>

| Endpoint | Needs | What it does |
|---|---|---|
| `GET /v1/health` | anyone | For an uptime monitor: `{ ok, version, d1, r2, mail_queued, guard_ok, guard_failed }`; 503 when the database or the document store does not answer. No company's data. `guard_ok` and `guard_failed` (24 Dec 2026): whether Sentinel Guard finished a pass in the last twenty minutes (eighty on a deployment whose only cron is hourly, var `GUARD_EVERY=hourly`) for more than half of its companies, and for how many the last pass failed; never a 503 ([Sentinel Guard](security/sentinel-guard.md#self-protection)). Also `mail.ok` (24 Dec 2026): false while this cloud has no mail provider, so no owner's notice is mailed; `npm run go-live:status` fails on it. Also `ai` (21 Dec 2026): which AI hop answers now, `{ invoice_reading, ask, hops: [{ hop, configured, state }], scope }` (anthropic, bedrock, workers_ai, parser; never a key, region or model id); a hop being down never makes it 503 ([AI availability](security/ai-availability.md)). Also `sanctions` (21 Dec 2026): the official sanctions list the engines screen against, `{ ok, status, version, updated_at, age_days, deployed, words, renewal }`: `status` is `fresh`, `stale` (older than 7 days), `missing` (never uploaded) or `unknown` (the database did not say); `ok: false` while missing or stale, when payments above the limit to pay alone are held; `deployed: false` when the list held is not the one committed with this deployment (normal: it renews itself every day). `renewal` (24 Dec 2026) says how that daily fetch stands: `{ ok, code, tried_at, failing_since, renewed_at, words }`. A warning, never a 503 ([sanctions screening](security/sanctions-screening.md#in-purser-cloud)). `ai.refuses` (22 Dec 2026): a service that refuses its calls because of the key or the bill, in fixed words and since when; empty when none does. Also `key_models` (26 Dec 2026): how the daily reading of the FIDO Alliance's list of unsafe kinds of approval key stands, `{ ok, code, tried_at, failing_since, read_at, list_no, age_days, words }`; an attempt that got no file is made again after three hours, a day that fails keeps the last list in force and never makes it a 503 ([a hardware key's model](security/post-quantum.md#hardware-security-keys-a-post-quantum-leg-kind)). |
| `GET /v1/status` | admin | The company's status for its owners: last runner push, mail queue (queued, refused, done), today's mail quota use, the runner's alert codes, the webhook's delivery state. |
| `POST /v1/health/report` | sync | The runner reports its health: alert codes and severities only (any words are dropped). Alerts raised or cleared since the last report are sent to the webhook. |
| `GET /v1/integrations` | admin | Where the accounting link (Moneybird) stands: not_connected, connected or attention; last sync, sent, failed, waiting for a person, the newest failure. From the runner's ERP sync results in the audit log; never a token (docs/moneybird.md). |
| `GET /v1/webhook` | admin | The alert webhook: URL, failures in a row, last attempt and status, when it was turned off. Never its secret. |
| `POST /v1/webhook` | admin | Set the alert webhook (https, a public host name, port 443, no credentials); returns the signing secret once. The secret, like an alert target and a chat hook's URL, is kept sealed (`cloud/src/sealedFields.ts`); without the sealing key `OAUTH_TOKEN_KEY` these three are refused with 409. Since 30 November (security review): a session needs a fresh passkey assertion (`x-purser-step-up`; the sign-in alone does not count), every owner is told, a webhook it replaces receives `webhook.replaced` first, and the new one hears nothing before `active_from` (24 hours, `ALERT_TARGET_DELAY_HOURS`) unless a second owner confirms it. |
| `POST /v1/webhook/secret` | admin | A new signing secret for the same webhook, shown once: `{ end_old_now? }`. For seven days each event carries both signatures in `x-purser-signature` (`t=…,v1=<present>,v1=<new>`): take an event when one of them holds, and nothing is missed. `end_old_now: true` when the old one leaked: it signs nothing from then on. A session needs a fresh passkey assertion; every owner is told. |
| `DELETE /v1/webhook` | admin | Remove the alert webhook; it receives `webhook.removed` first, and every owner is told. A session needs a fresh passkey assertion. |
| `GET /v1/evidence-sink` | admin | The company's evidence sink (30 November, `cloud/src/evidenceSink.ts`): the S3-compatible bucket outside Purser's account that receives every new audit checkpoint and every security event, one signed object each, content-addressed, never overwritten. Where it writes, objects written, the last status; never a secret. |
| `POST /v1/evidence-sink` | admin | Set it: `{ endpoint, bucket, region, prefix, access_key_id, secret_access_key }` (put-only credentials; an Object Lock bucket in another account). Answers the objects' signing secret once; the bucket's secret is kept sealed and never answered. A signed-in owner with a fresh passkey assertion, never a key; every owner is told; it writes nothing before `active_from` unless a second owner confirms `evidence.main`. [security.md](security.md#external-evidence-sink-30-november) |
| `DELETE /v1/evidence-sink` | admin | Remove it (what it holds stays in the bucket). A signed-in owner with a fresh passkey assertion; every owner is told. |
| `GET /v1/alerts` | admin | Approval alerts: the targets (masked, each with `pending` and `active_from`), which channels this cloud can send on, what still waits to hear (`pending`) and the latest deliveries and their status. |
| `POST /v1/alerts/targets` | admin | Add an alert target `{ channel: email \| slack \| teams \| ntfy, target }`. A signed-in owner with a fresh passkey assertion (`x-purser-step-up`; the sign-in alone does not count); never a key. Every owner is told; it hears nothing before `active_from` (24 hours) unless a second owner confirms it. |
| `POST /v1/alerts/pending/{id}/confirm` | admin | A second owner confirms a waiting target (`alert.<id>`, `chat.slack`, `chat.teams`, `webhook.main`): it hears from now on. A signed-in owner with a fresh passkey assertion, never the owner who made the change or an account with their name (409 `own_change`), never a key, and only one who was here with that passkey and name a day before the change (409 `too_new`, `asker_renamed`: `cloud/src/deciders.ts`). Who made the change is held to the same day: a new account, a new passkey in an old one, or a key either made gets everyone 409 `asker_new`, and the target waits its time. Every owner is told. |
| `DELETE /v1/alerts/targets/{id}` | admin | Remove an alert target (a signed-in owner, fresh passkey assertion). The removed target is told on its own channel; every owner is told. |
| `GET /v1/chat-hooks` | admin | Slack and Teams: whether the company's own Slack incoming webhook and Teams Workflow webhook are set (host only, never the URL) and their delivery state. |
| `POST /v1/chat-hooks/{product}` | admin | Set the company's `slack` or `teams` webhook URL `{ url }` (exact allow list; a signed-in owner, step-up; never a key). Purser posts `approval.needed`, `payment.paid` and `books.closed` there. A fresh passkey assertion; every owner is told; a hook it replaces is told; the new one hears nothing before `active_from` unless a second owner confirms it. |
| `DELETE /v1/chat-hooks/{product}` | admin | Remove the company's Slack or Teams webhook (a signed-in owner, fresh passkey assertion); the hook is told first, and every owner is told. |
| `POST /v1/chat-hooks/{product}/test` | admin | Post one test message to the company's Slack or Teams webhook: `{ delivered, status }`. |
| `GET /v1/security/settings` | admin | The company's security settings: `step_up`, whether sensitive settings ask for the passkey again after five minutes ("Ask again before sensitive changes"; on by default since 5 December 2026); `idle_minutes`, after how long a session nobody uses ends (0: as the role says, 15 or 30 minutes; never longer than that); `mail_days`, how many days an e-mail stays that brought no invoice (30, 14 or 7). |
| `GET /v1/security/encrypted` | admin | What is encrypted of the company's, counted from the database when asked (Settings, "What is encrypted"; `cloud/src/encryptedView.ts`): the key (whose, and whether it can be used now); per kind (files, texts in the engine's ledger, papers, asks, secrets, Purser's own check) how much is encrypted, how much stands readable and what it waits for (the daily job, the conversion of the ledger, a key), and how much does not open, tried on the newest 25 of each column; null where it could not be counted. The fingerprints of account numbers with and without a key, and what stays readable. Numbers only, never a value. A signed-in owner; a key cannot. |
| `POST /v1/security/settings` | admin | One setting a request: `{ step_up: boolean }`, `{ idle_minutes: 0, 15, 10 or 5 }` or `{ mail_days: 30, 14 or 7 }` (`cloud/src/securityChoices.ts`). Stricter starts at once, a shorter session time for everyone signed in now too; less strict (step-up off, longer sessions, e-mail gone sooner) answers 202 with `waiting` where someone else decides too: a day, or a second person's passkey. A signed-in owner after a fresh passkey assertion (the sign-in alone does not count), whatever the setting; never a key. A security event records each switch, and every owner is told. |
| `POST /v1/security/devices/lost/challenge` | admin | Start a lost-laptop report (`purser/device-lost/v1`: company, device, `reported_at` within the last 24 hours, `revoke { notary_key_ids, vault_key_ids }`, `wipe`) for this company: a one-time challenge for the signed-in owner and this exact report, valid five minutes: `{ challenge_id, report_sha256, nonce }`. The page derives what the passkey signs (the report's own domain, `lostChallengeOf` in src/notary/revocation.ts, never an approval's); nothing is recorded. A signed-in owner after a fresh passkey assertion, never a key ([docs/security/purser-os-hardening.md](security/purser-os-hardening.md), 10). |
| `POST /v1/security/devices/lost` | admin | Report a lost or stolen Purser OS laptop: `{ challenge_id, report, credential_id, assertion }`, the signed-in owner's own device-bound passkey over the report's one-time challenge. Records the revocation of the notary and vault keys the report names, for this company only (a revoked key stays revoked; the challenge is used once), and the company's engine no longer counts the revoked notary keys' co-signatures. 403 for a used or expired challenge, another company's or a stale report, another person's passkey or a signature that does not verify. A synced (backup-eligible) passkey: 403 with code `device_bound_passkey_required`, saying how to add a device-bound one (your own enrolment, `POST /v1/users/{id}/enrolment`, on a security key or a passkey kept on one device; [docs/security/purser-os-hardening.md](security/purser-os-hardening.md), 10). |
| `GET /v1/security/devices/revocations` | admin | The company's revoked device keys from lost-laptop reports, and each reported device itself (kind `device`, key_id `device:<device>`, one for every report, whatever keys it names): `{ revocations: [{ key_id, kind, device, company, revoked_at, report_sha256 }] }`, oldest first; this company's only (what N1's `NOTARY_REVOCATIONS_FILE` holds). |
| `GET /v1/security/customer-key` | admin | The company's own key (Settings, Security, "Your own key"): mode (`platform`, `byok` or `hyok`), provider (`aws-kms` or `gcp-kms`), the key's ARN or resource name and its 8-character id, state (`platform`, `migrating`, `enforced`), when it was last checked and since when it refuses Purser, if it does; which KMS this cloud reaches. Never key material: Purser holds none ([docs/security/byok.md](security/byok.md)). |
| `POST /v1/security/customer-key` | admin | Seal the company's secrets under its own key: `{ mode: byok \| hyok, provider: aws-kms \| gcp-kms, key }`. Purser first makes and unwraps a data key under it (bound to the company), then seals every secret it keeps for the company under it, and from then on refuses any value under its own key. A signed-in owner after a fresh passkey assertion, never a key; every owner is told. `{ mode: platform }` once set is refused (`byok_downgrade_refused`): revoking the key in the KMS is how it ends. |
| `POST /v1/security/customer-key/check` | admin | Check the company's own key now: Purser makes and unwraps a data key under it. After access was restored in the KMS, this clears "refuses Purser since". The answer is the setting, as `GET`. |
| `GET /v1/airwallex/account` | admin | The company's Airwallex account opened through Purser as a platform: its id and onboarding status; `switched_on: false` when the cloud does not offer it ([airwallex-platform.md](airwallex-platform.md)). |
| `POST /v1/airwallex/account` | admin | Open that account (a signed-in owner only, after agreeing to Airwallex's terms): `business_name`, `country_code`, `email`, `agreed: true`. One per company; 404 when not switched on. |
| `POST /v1/airwallex/onboarding-link` | admin | Airwallex's hosted onboarding link for the company's checks (a signed-in owner only); short-lived and never stored. |
| `GET /v1/airwallex/binding` | sync | The company's binding to its own Airwallex account (tenant, account id, status, name, Purser's fee account), signed with Purser's platform Ed25519 key for an hour. The runner fetches it on every sync and pays only from the account in it while it is active (docs/airwallex-platform.md). 404 while there is none. |
| `POST /v1/airwallex/webhook` | anyone | Airwallex's `account.*` webhooks, signed (`x-timestamp`, `x-signature`): each makes the cloud read the account back from Airwallex, and the status is the account object's, never the body's. |
| `POST /v1/airwallex/account/refresh` | admin | Read the account's onboarding status from Airwallex now (a signed-in owner only), for a late or missed webhook; only the id and status are kept ([real-customers.md](real-customers.md)). |
| `GET /v1/connect` | admin | The accounts the company connected by OAuth (Airwallex, Moneybird): status, the Airwallex account id, scopes, when; `switched_on: false` when the cloud does not offer it. Never a token ([real-customers.md](real-customers.md)). |
| `POST /v1/connect/{provider}/start` | admin | Start connecting the company's own `airwallex`, `moneybird`, `xero`, `quickbooks` or `exact` account (a signed-in owner only): the provider's sign-in and consent URL, with `state` and, for Airwallex, PKCE. |
| `GET /v1/connect/{provider}/callback` | anyone | Where the provider sends the browser back: forwards `code` and `state` to the console in the address's fragment; stores nothing. |
| `POST /v1/connect/{provider}/finish` | admin | The owner who started it sends `code` and `state`; Purser exchanges the code server side and keeps the tokens sealed (AES-256-GCM) for this company only. |
| `GET /v1/connect/{provider}/token` | sync | For the company's own runner: a short-lived access token for its connected account, refreshed one at a time when needed. A key gets only its own company's token. |
| `DELETE /v1/connect/{provider}` | admin | Disconnect (a signed-in owner only): the tokens are removed at once; Moneybird's are revoked at Moneybird. Airwallex documents no revocation for apps: the owner also removes Purser in Airwallex's settings. |
| `POST /v1/connect/airwallex/webhook` | anyone | Airwallex's `partner_connection.disconnected`, signed (`x-timestamp`, `x-signature`; the scheme is unconfirmed for partner webhooks): the connections of the accounts it names end. |
| `GET /v1/openapi.json` | anyone | This API, as OpenAPI 3.1. |
| `GET /v1/openapi.read.json` | anyone | The read API alone (every GET a read-scoped key may call), as OpenAPI 3.1. |
| `GET /v1/connections/mine` | admin | Your connections: each of the company's connections connected, not connected or not available on this cloud (never a secret). |
| `POST /v1/connect/xero/bills` | admin | Send the company's supplier invoices to its own connected Xero organisation as DRAFT bills, once each, at most 25 a push `{ from?, to? }` (a signed-in owner). Never authorised or paid in Xero. |
| `GET /v1/approval-logs/{log}` | anyone | One company's approval log for whoever was given its id ([docs/security/approval-log.md](security/approval-log.md)): the signed head and the blinded leaves. It names no company, person, payee or amount. |
| `GET /v1/connections` | anyone | Every connection Purser has to other systems, each labelled live, sandbox, testnet, format export or built and not tested live, with its guide; the payment rails listed apart ([integrations/README.md](integrations/README.md), [connections.md](connections.md)). The console shows it on its Connections page. |
| `GET /v1/admin/companies` | platform admin | The companies on this cloud for the operator: each one's Airwallex account and status, the supplier payouts that moved and those waiting, and Purser's fees taken, from what the runners pushed (no key, no account number); `books` when its engine's books are refused or changed (null: nothing wrong); and `pilots_not_told`, the ended pilots that stay open because no notice of the end reached anyone. The console shows it at `#/platform`. |
| `GET /v1/admin/feedback` | platform admin | The pilot users' feedback, newest first (at most 200): company (its id and name), who sent it (an id), the text and when. |
| `GET /v1/admin/pilot/ends` | platform admin | The pilots in their last week or over, and every pilot that asked or answered something (24 Dec 2026, `cloud/src/pilotNext.ts`): the days, the requests with how to reach them, the three answers, what to do next, and a text to send, made by code from the company's own counts in its language. A person sends it. Also one closed at the upper limit with a request nobody answered. |
| `POST /v1/admin/tenants/{id}/pilot/next/{request}/done` | platform admin | One request of a pilot company was answered: it leaves the list of what to do. 404 when there is no such open request at that company. |
| `GET /v1/admin/progress` | platform admin | How far each test company got (23 Dec 2026, `cloud/src/pilotKeyProgress.ts`): its key used, its invoices, payments signed and paid, and when it was last seen. Counts and times, never a supplier, an amount, a number or a person. The console shows it at `#/platform` under *Pilot keys*, where one press makes up to ten test companies through `POST /v1/admin/tenants`. |
| `GET /v1/admin/progress/{id}` | platform admin | What was done in one test company, newest first, at most 60 lines: which step, when and how often. 404 for a company that is not a test company, is closed or does not exist. |
| `GET /v1/admin/tenants/{id}/pilot/progress` | platform admin | One pilot company's onboarding progress, as `GET /v1/pilot/progress` gives it to the company: kinds and counts, never who. |
| `POST /v1/admin/tenants/{id}/legal-hold` | platform admin | Put a company's records on legal hold: `{ reason }` (the order or request, never personal data). While it holds, the retention purge passes the company by and no person's data is erased (P15-017). |
| `POST /v1/admin/tenants/{id}/breach-notice` | platform admin | Tell a company of a data breach at Purser that touches its data (Art. 33(2) GDPR, 24 Dec 2026, `cloud/src/incidents.ts`): its name typed (`confirm_name`), the number of its case in the breach desk (`reference`, `BR-2026-001`; `INC-2026-001` for one without a case; 409 `use_case` while the company is in an open case), when Purser knew (`aware_at`), what happened, the effects, what was done. Opens an entry in the company's own record, its 72 hours counted from this notice, and tells every owner (what the breach desk shows goes in the same entry: one record, one clock) in the words of [the incident plan](compliance/incident-response.md#template-telling-an-affected-company). `incident`: a further notice on the same one. The answer says which owners got the e-mail. The answer carries a `note` when an owner got no e-mail, when nobody did (no owner found, or the owners could not be read) or when the security event was not written; that is logged as an error too |
| `DELETE /v1/admin/tenants/{id}/legal-hold` | platform admin | Release the hold; the purge and erasures go on as before. |
| `GET /v1/admin/legal-holds` | platform admin | The companies on legal hold: reason, who set it, when. |
| `GET /v1/admin/security-log` | platform admin | The cloud's security event log, newest first (`kind`, `since`, `limit` up to 500): sign-ins and their failures, refusals (403), rate-limit hits (429), the admin's own actions, key, passkey, people and policy changes, exports, webhook signature failures, tamper alarms and the alarms they raised. The same integrity finding of the same company (its kind and the details that name it) is raised when it first appears and at most once a day after; a daily repeat is marked `standing`, and the findings found again in the last week are listed apart (`standing`), so a new one shows at once; `GET /v1/health` stays `security.ok: false` while one is found again. Ids and networks (an address cut to /24 or /48) only, never a secret. Append-only in the database (`cloud/src/securityLog.ts`). |
| `GET /v1/admin/sealing-keys` | platform admin | A planned change of this cloud's sealing keys: per key its state, how many data keys and values still open only with the old one, and from which day the old one may go. Counted from what is stored now; the keys' public ids only ([key-management.md](security/key-management.md#changing-the-sealing-key-without-its-old-value)) |
| `GET /v1/admin/tls-probe` | platform admin | The key exchange this Worker's `fetch()` negotiates with each partner host, as each Cloudflare-fronted host's `/cdn-cgi/trace` reports it. A fixed list of hosts, a GET without credentials. |
| `POST /v1/admin/passkey/challenge` | platform admin | A named platform admin asks for a one-time challenge to register, or step up with, their own passkey (X-PLAN-002; cloud/src/adminPasskeys.ts). |
| `POST /v1/admin/passkey` | platform admin | Registers the calling admin's own passkey (one per admin key id; the sign-in domain, never the approve one). |
| `POST /v1/admin/step-up` | platform admin | The admin's passkey assertion over that challenge; returns a 5-minute step-up token bound to the admin and their key, required for platform routes in production. |
| `GET /v1/admin/freeze` | platform admin | The platform freeze (21 Dec 2026): on or off, since when, by which admin and why. |
| `POST /v1/admin/freeze` | platform admin | Set or lift the platform freeze, `{ on, reason }`: a named admin with a fresh passkey step-up, in every deployment. While it stands every write answers 503 `platform_frozen` (reads, the sign-in and the admin's routes excepted) and the bank gateways send nothing. It only stops. |
| `GET /v1/admin/acts` | platform admin | The acts on a company that wait a day because they loosen something (`cloud/src/platformActs.ts`). `asks` says what exactly changes. Nothing starts when the asking admin has no working key any more (`admin_gone`) or what it changes was changed since (`changed_since`). |
| `POST /v1/admin/acts/{act}/confirm` | platform admin | A second named admin with their own passkey starts one at once; 403 `not_second` for the one who asked, their other keys, or a passkey made in the day before. |
| `POST /v1/admin/acts/{act}/stop` | platform admin | Any admin stops one that waits. |
| `GET /v1/admin/look-backs` | platform admin | Each emergency freeze and what was written when somebody looked back on it, within three days. |
| `POST /v1/admin/look-backs/{lookback}` | platform admin | Writes down, once, what happened and whether it was right: `{ note }`. |
| `POST /v1/admin/tenants/{id}/quota` | platform admin | `{ times, days, reason }`: one company may add more people, invites and keys than usual for some days; every owner is told. |
| `GET /v1/admin/browser-reports` | platform admin | How often a browser refused something on a page, per day and rule; counts only. |
| `POST /v1/browser-reports` | anyone | Where a page's content security policy reports to: counted per day and rule, nothing else kept; limited per address and per day. |
| `GET /v1/admin/breach` | platform admin | The breach desk (a named admin with a fresh passkey step-up, in every deployment): the newest 50 cases with their one next step, the early signs of the last 72 hours in the security log, whether the platform is frozen, and the companies to pick from. |
| `POST /v1/admin/breach` | platform admin | Something may have leaked: { kind, since (or null: unknown), companies ([ids], all, or null: unknown), own_data, ongoing, key_id? }. Opens a case, seals the security log of the period with a fingerprint and freezes what the answers call for (sessions, keys, the platform). { preview: true } only says what that would be; { practice: true } keeps the case apart and freezes nothing. It pays and approves nothing and tells nobody. |
| `GET /v1/admin/breach/{id}` | platform admin | One case: its state, the clocks the law starts (a due moment only where the law gives one), the one next step, every line on record and whether the chain of hashes is intact. |
| `POST /v1/admin/breach/{id}` | platform admin | Adds one line to a case: a fact, a company, a count, a decision with its reason (not reporting too), who was told and when, a freeze tried again or lifted, the notice shown to a company (it then stands in that company's own record too, with its 72 hours), closing. Nothing on record is changed. Refused: personal data or a key in the words, a moment in the future, not reporting while a risk is likely, closing with an open end. |
| `GET /v1/admin/breach/{id}/papers` | platform admin | The papers of a case as drafts, in English and Dutch: ?tenant= for one company (the notice to it, the fields of the AP's form for its own report, a message to its people), without it for Purser's own data. What only a person can fill in is marked and counted. Nothing is sent. |
| `POST /v1/admin/signin/challenge` | anyone | A challenge for a platform admin's sign-in with the passkey alone: no data, used once, five minutes. |
| `POST /v1/admin/signin` | anyone | The admin passkey's assertion over that challenge; the passkey names its admin, whose admin key must still be live. Returns an eight-hour admin session (ended at once if that key is removed, replaced or expires) and a first five-minute step-up. The key is needed once, to register the passkey. |
| `POST /v1/admin/tenants` | platform admin | Create a company and its first owner; returns the starter key once (a week, the first owner's passkey only). `sandbox: true` makes it a sandbox company, `pilot: true` a pilot company (a sandbox with the pilot's quota and caps); see [Sandbox mode](#sandbox-mode-the-pilot-sandbox). |
| `POST /v1/admin/tenants/{id}/starter-link` | platform admin | A new start link for a company nobody started (22 Dec 2026, `cloud/src/starterLink.ts`): the first one lasts 7 days. Answers the new starter key once, as making the company does; the older starter key, the invite it opened, that owner's sessions and any account linked through it (Google, GitHub, ...) stop in the same write, since the older link may have reached the wrong person; `unlinked` names the kinds of account. 409 `already_started` once anyone at the company has, or had, a passkey: then it is an owner recovery, with two platform admins. In both logs, never with the key. |
| `POST /v1/admin/tenants/{id}/pilot` | platform admin | The platform owner's settings of a sandbox company: `{ sandbox?: true, pilot?, invoice_quota?, invoice_max_eur?, day_eur?, month_eur?, budget_eur?, reason? }`: its quota and caps. A limit that goes up, and `pilot: false`, need a reason (400 `reason_required`), kept in the company's log and the platform's; lowering one does not. The sandbox itself is set only when the company is made: an existing company is never turned into one here (409 `not_sandbox`), and a sandbox is never taken out of it. Every owner is told. |
| `POST /v1/admin/tenants/{id}/pilot/window` | platform admin | Extends a pilot company's window after it asked to go on: `{ days, invoices, reason }` (400 `reason_required` without a reason, which both logs keep). More invoices also raise the company's invoices a month to the new limit, so they can be used in the same month; its practice invoices and money limits stay. A pilot runs 30 days and 100 of its own invoices (practice invoices not counted) from its first use; after that it stays readable and nothing new is taken in, released or paid (403 `pilot_ended`), also not what was signed before the end, at either bank, until extended. Every owner is told. |
| `POST /v1/admin/sanctions` | platform admin | The platform owner only (an admin key with every scope): The official sanctions list the engines screen every payee against. Each deployment loads its own list by itself, and renews it from the EU's own file every day; this upload is the repair by hand ([owner steps](security/sanctions-screening.md#owner-steps-by-hand)). The body is `docs/evidence/sanctions/sanctions-list.json` exactly as committed (`Content-Type: application/json`, send it with `--data-binary`; at most 8,000,000 bytes). Its SHA-256 must be the dataset hash of the deployed `docs/evidence/sanctions/record.json`: a tampered, older or other list is refused (409 `sanctions_list_mismatch`) and nothing is written; a list the schema refuses is 400 `sanctions_list_invalid`; a newer list that is whole, such as one renewed by itself, stays (409 `sanctions_list_older`). Answers `{ sanctions: { sha256, version, built_at, entries, parts, uploaded_at } }`; every company's engine uses it within five minutes. One list for the deployment, kept in D1 in parts (`sanctions_list`, `sanctions_list_parts`), no company's data. |
| `POST /v1/admin/tenants/{id}/kyb` | platform admin | Records a company's business identity check before it becomes a pilot ([docs/pilot/kyb.md](pilot/kyb.md)): `{ company_name, registration_number, country, signatory_name, signatory_email, company_domain, screening, potential_hit_review?, domain_mismatch_reason?, confirmed: true }`. Of the signatory's e-mail only its domain is kept; `screening` is the output of `npm run sanctions:screen` for the company and the signatory. The company and the signatory are screened again against the list Purser Cloud holds: refused with no list uploaded, another list than the screening's that is not newer, a newer one that finds a listed name the screening does not name, or a stated result that says less than this screening finds (409 `kyb_screening`; an exact hit 403 `kyb_sanctions_hit`). Refused for a company in RU or BY (403 `kyb_country`), an exact sanctions hit (403 `kyb_sanctions_hit`), a potential hit without its review, a screening of other names, another list or older than 24 hours, or a signatory off the company's domain without a reason (409). Answers 201 `{ kyb }`. |
| `GET /v1/admin/tenants/{id}/kyb` | platform admin | A company's business identity check as recorded, or 404. |
| `POST /v1/admin/tenants/{id}/agreement` | platform admin | The platform owner only (an admin whose key has every scope; one with only `tenants` gets 403): records the pilot agreement a company signed ([docs/pilot/agreement-gate.md](pilot/agreement-gate.md)): `{ version, language (en or nl), signed_on, signatory_name, signatory_role, leak_contact: { name, email, phone }, confirmed: true }`. The SHA-256 of each text accepted with that version is stored with it, from [binding-texts.json](compliance/binding-texts.json); a hash in the request is refused, and so is a version that is not in that file (400 `agreement_version`). Only a person signed in with their own admin passkey, asked for it again; an admin key, with or without a step-up, is refused (403 `agreement_person`). Until it is recorded the company's own invoices, e-mails, files and connected systems are refused (403 `agreement_missing`). A day still to come is 400 `agreement_day`. A new record replaces the old one. Every owner is told the version and the day. Answers 201 `{ agreement, leak_contact, replaced }`. |
| `POST /v1/admin/tenants/{id}/agreement/withdraw` | platform admin | The platform owner in person, as for recording it: `{ confirmed: true }` withdraws the company's recorded agreement. Its own new invoices are refused from then on (403 `agreement_withdrawn`); nothing is deleted and no payment is stopped. Told to every owner and logged. Answers `{ agreement, already }`, 404, or 409 `agreement_replaced` when a new record was made at the same moment (nothing is withdrawn). Works under the platform freeze. |
| `GET /v1/admin/tenants/{id}/agreement` | platform admin | A company's signed agreement as recorded, or 404. |
| `GET /v1/admin/subprocessor-agreements` | platform admin | Purser's own agreement with each subprocessor the data processing agreement names, as recorded, and in words what is missing: `{ items: [{ id, name, in_annex, needed, why, missing, agreement }], missing }`; `needed`: an invoice can reach it. While a needed one is missing no company's own invoices are taken in (403 `subprocessor_agreement_missing`; [agreement-gate.md](pilot/agreement-gate.md#pursers-own-agreements)). |
| `POST /v1/admin/subprocessor-agreements/{id}` | platform admin | The platform owner in person (an admin session, a fresh passkey check; a key is 403 `agreement_person`): `{ counterparty, document, agreed_on, read_by, confirmed: true }`. Answers 201 `{ agreement, missing }`; 404 for a provider that is not named. |
| `POST /v1/admin/subprocessor-agreements/{id}/withdraw` | platform admin | The same person and check: `{ confirmed: true }` marks an agreement that ended as withdrawn; its row stays. Answers `{ agreement, missing }`, or 404. |
| `GET /v1/admin/leak-contacts` | platform admin | For an incident ([incident-response.md](compliance/incident-response.md)): whom to call at each company when its data may have leaked, closed ones too until they are purged: `{ items: [{ id, slug, name, closed, contact or null }] }`. After a fresh passkey check; works under the platform freeze. |
| `GET /v1/admin/copies-elsewhere` | platform admin | What Purser's owner still has to ask of other services after a person or a company was erased, the first due first: `{ items: [{ id, company, person, place, what, due_on, late, since }] }`. An admin session and a fresh passkey check. |
| `POST /v1/admin/copies-elsewhere/{id}` | platform admin | The platform owner in person closes one with `{ outcome: erased, none_found or kept_by_law, proof, confirmed: true }`: the proof says where the answer is and is shown to the person or company, so an e-mail address, an account or a phone number in it is refused (400 `proof_names_someone`). 404 when it is not open yet or any more. |
| `POST /v1/admin/tenants/{id}/mail-route` | platform admin | Makes (or confirms) a company's mail address `<slug>@<MAIL_DOMAIN>`, routed to this Worker by a literal Cloudflare Email Routing rule; made when the company is made (with the secret `MAIL_ROUTE_TOKEN`), and this asks again. It only adds a rule for this address; it never changes or deletes one. |
| `GET /v1/sandbox` | read | Whether the company is a sandbox or a pilot: the test IBANs it may use, the routes refused to it, this month's invoices against the quota, and the pilot's test money (caps, what moved, its balance). An ordinary company answers `{ sandbox: false, pilot: false }`. |
| `POST /v1/sandbox/invoices` | ap | A sandbox company only, the console's manual form: an invoice typed in (`{ supplier: { name, iban, ... }, invoice_no, issue_date, due_date, currency?, lines: [{ description, quantity, unit_price }], vat_rate?, vat_case?, credit_note?, note? }`), parsed strictly as untrusted data, its IBAN a test IBAN only (400 `sandbox_real_iban`), rendered to a watermarked PDF and filed through the same inbox; counts against the quota. One's own PDF goes to `POST /v1/engine/documents`. |
| `POST /v1/sandbox/copies` | ap | A sandbox company only (403 `not_sandbox` for a live one), a signed-in person only, never a key: `{ invoice_id }` of its own invoice that is blocked for nothing but its real bank account. Files a practice copy (`src/lib/practiceCopy.ts`, the same code as the free trial's test copy): its own number (`Practice-copy-…`), a supplier on file with a test IBAN, an amount inside the sandbox's range, "Practice copy" on the PDF, in the terms and in the note. The original stays blocked. An original the other checks would hold (a duplicate, a changed account, the sender) gives no copy: 409 `copy_held`; asked twice, the same copy. |
| `POST /v1/sandbox/generate` | ap | A sandbox company only: `{ pack (mixed, fraud_week, month_end), n (1 to 25), seed? }`: realistic test invoices, deterministic from the seed (one is made and returned without it), each rendered to a PDF watermarked SANDBOX · TEST MONEY and mostly carried by its e-mail, filed through the engine's inbox and checked like any invoice; each counts against the monthly quota. Answers `{ pack, seed, filed, not_filed }`. |
| `POST /v1/sandbox/reset` | admin | A sandbox company only; a signed-in owner with a fresh passkey assertion: `{ confirm: "RESET" }`. Never a wipe: 409 `sandbox_busy` while a payout is submitting, open, in its cancel window or not reconciled, or a payment waits for the CFO. Otherwise the invoices not yet paid are archived (rejected, audited) and queued mail is set aside; payouts and request ids, documents' hashes, approval keys, the audit chain, object history, idempotency keys and anchors are kept. Every owner is told. |
| `POST /v1/sandbox/practice-limit` | approve | A sandbox company only; whoever approves its payments, signed in with a passkey and freshly checked (never a key or a look-around session): from now on Purser pays a practice invoice it made itself, up to EUR 500.00, without a signature, at the made-up bank only and 60 in all (`src/policy/practiceAlone.ts`). `{ on: false }` switches it off. Answers `{ state: on, off or own_limit, limit }`. Every other invoice still needs the signature. |
| `POST /v1/sandbox/time` | ap | A sandbox company only, a signed-in person: what invoices cost it today (`{ invoices, invoices_per, hours, hours_per }`). Asked again, the new answer replaces the old one. |
| `GET /v1/sandbox/time` | read | A sandbox company only: the hours Purser saved on the invoices it finished, in proportion to that answer (`cloud/src/savings.ts`); a month only from five of its own finished invoices, null before. |
| `GET /v1/sandbox/time.pdf` | read | The same as a statement (PDF, `?lang=` en or nl): the sentence, its working and every finished invoice. 409 until the two questions are answered. |
| `GET /v1/sandbox/report.pdf` | read | The report a pilot ends with (PDF, `?lang=` en or nl), for whoever decides: what came in, what was paid and by whose decision, what was held and why, what went wrong, and every payment with its fingerprint (`cloud/src/keepsReport.ts`). It names no saving and no price. |
| `GET /v1/sandbox/accountant.pdf` | read | One page for the company's accountant (PDF, `?lang=` en or nl): what they get, how an invoice goes into the books, with one from the company's own ledger, and how to check it (`cloud/src/keepsAccountant.ts`). Both are drawn at most 12 times a minute for one company, and count as an export of data in the security log and the monthly report. |
| `GET /v1/sandbox/claude` | read | A sandbox company only: what Claude did for it, counted from its own audit log: calls and tokens, reading and deciding, and the cost at list price. Never what was read. |
| `GET /v1/usage` | read | This month's invoices taken in, for the pilot's meter: `{ month, used, quota, remaining, percent, by_channel, milestones_reached }` (25, 50, 75 and 100 percent), and `mail_waiting_new_senders`: e-mails that wait for a place of the day for senders the company does not know yet, `mail_waiting_from`: their senders, and `intake_ended`: why a pilot takes in no more. |
| `GET /v1/admin/tenants/{id}/books` | platform admin | A company's books in the read model beside its engine's own ledger (24 Dec 2026, `cloud/src/engine/booksRepair.ts`): `{ plan }` with how many rows the engine did not write, which of its own differ, and `plan_sha256`, what a repair is asked with (null: nothing to repair). 409 with a code when none may be made (`runner_books`, `engine_behind`, `no_key_pushed`). `engine_head` is `unknown` where it was never noted how far the engine had come. Reads only. |
| `POST /v1/admin/tenants/{id}/books/repair` | platform admin | Puts those books back to the engine's ledger: `{ reason, plan_sha256, engine_not_restored? }`, a named admin with a fresh passkey step-up (`x-purser-admin-step-up`), in every deployment; never an owner, a sync key or an agent. What the engine did not write is set aside, never deleted; its own rows stay; an engine restored to an older copy is refused, and where that cannot be known the admin must state `engine_not_restored: true` (409 `origin_unknown`); the same plan twice is a 409; at most 200 rows a call (`left`). It pays, signs and approves nothing. Every owner is told, with the reason. |
| `GET /v1/admin/tenants/{id}/gateway-record` | platform admin | The newest checkpoint of this company's signed record that the bank gateway has seen: `{ kept }`, its number, or null. 503 when the gateway does not answer. |
| `POST /v1/admin/tenants/{id}/gateway-record` | platform admin | After a real restore: accept the company's record as it stands now, so payments go on from there: `{ kept, reason }`, `kept` as GET answers it. A named admin with a fresh passkey step-up (`x-purser-admin-step-up`), in every deployment; every owner is told with the reason. It waits a day (202) unless a second named admin starts it, and an owner or the CFO can stop it. It pays, signs and approves nothing. 409 when the gateway keeps another number by now ([runbook.md](runbook.md), "The bank gateway after a restore"). |
| `POST /v1/admin/tenants/{id}/recovery` | platform admin | The first of two platform admins: an owner lost their passkey. `{ owner_id, check }`, where `check` is how the owner was checked out of band (`video_call`, `in_person` or `phone_callback`; no free text). Answers 202 `{ request_id, status: "awaiting_second_admin", requested_by, expires_at }`: no key yet. A day long, one open per owner; the legacy admin token takes no part. Told to the owners (security event `recovery.requested`, webhook `security.recovery_requested`). There is one platform admin today, so no recovery can be completed yet. |
| `POST /v1/admin/tenants/{id}/recovery/{request}/approve` | platform admin | The second platform admin: a named admin key other than the one that asked approves the open request, and only then is the one-time recovery key issued for that owner: a day long, good only for that owner's passkey enrolment. Redeemed, it removes the owner's old passkeys, ends their sessions and is spent, in the same write as the new passkey. A new approval key the owner then enrols cools off 72 hours. One open recovery per company. The security event `recovery.issued` names both admins. |
| `GET /v1/recovery` | read | The company's owner recoveries that can still be stopped: waiting for their second platform admin, or issued with the recovery key not redeemed yet. An owner, or an approver whose own approval key is past its cooling-off; never a key. |
| `POST /v1/recovery/{request}/cancel` | read | Cancel one of them from inside the company, after a fresh passkey assertion (`x-purser-step-up`): the request can no longer be approved, or the unredeemed recovery key is revoked with any invite it started. Same callers. Told to every owner (`recovery.cancelled`). [security/approver-continuity.md](security/approver-continuity.md). |
| `POST /v1/auth/challenge` | anyone | Start a passkey sign-in: a one-time challenge for the company. |
| `POST /v1/auth/login` | anyone | Finish a passkey sign-in; returns a session token: `expires_in` is how long it lasts idle (15 minutes for an owner or CFO, 30 for an accountant, viewer or clerk), each request moving its end on, `absolute_expires_in` its most (8 hours). Every answer to a request with it says the seconds left in `x-purser-session-left`. |
| `POST /v1/auth/starter` | read | With a start key only: look around its sandbox company, before any passkey: a session that reads, makes practice invoices and starts the first passkey, and nothing else (`STARTER_WRITES` in `cloud/src/auth.ts`; every other write answers 403 `passkey_required`). It ends with the key. A company that is no sandbox answers 403 `not_sandbox`. |
| `POST /v1/auth/enrol` | anyone | Enrol a person's passkey with the single-use enrolment an owner started: the new passkey signs the enrolment's secret. After an owner recovery the answer names the linked accounts it removed (`accounts_unlinked`). |
| `POST /v1/auth/invite` | anyone | What an invite is for, from its secret: the company's address and name and the person; nothing is used up. |
| `POST /v1/auth/guest` | anyone | Try as guest: a read-only session (viewer, 15 minutes) for the demo company, made from demo data (no real money, no real company); no passkey, no e-mail. |
| `POST /v1/auth/step-up/start` | read | A signed-in person starts a fresh passkey check for sensitive settings: a one-time challenge. |
| `POST /v1/auth/step-up` | read | Finish it with the person's own passkey: a step-up token for five minutes, bound to this session (`x-purser-step-up`). |
| `POST /v1/auth/logout` | read | Sign out: every session of the signed-in person ends. |
| `POST /v1/feedback` | read | A pilot user's feedback (X-591-074): `{ text, kind?, page? }`: the text, at most 2,000 characters; kind `bug`, `idea` or `question`; page, the console page it came from (`#/…`), both filed in front of the text, for this company; any signed-in person or key. Only the platform operator reads it. At most 20 a day per person or key (429). |
| `GET /v1/feedback` | read | The notes this company sent (the pilot desk's My reports): newest first, at most 50; this company's only. |
| `GET /v1/pilot/progress` | read | A pilot company's onboarding progress ([checklist](pilot/onboarding-checklist.md)) from its own records: each step done, open (with the records it lacks) or outside (no record here can show it); kinds and counts only, never who. |
| `GET /v1/pilot/summary` | read | Where a pilot company stands: { days, days_left, ends_on, ended (null, days or invoices), end: the phase and the days it ends, closes, is deleted and the copies are gone, invoices: { used, limit, left } (its own), practice: { used, quota } (the generated ones, apart), claude: { used, allowance, practice: { used, at_most } }, payment_max_cents, report, warned (its end is five days away or past), closes_on and receipt (once ended: when Purser closes it unless extended, null while nobody could be told yet, and the page that confirms the deletion) }. { pilot: false } for any other company. Changes nothing but this: an owner who opens it after the notice of the end has been told. Test money. |
| `GET /v1/pilot/closing` | read | A pilot company's closing page (24 Dec 2026, `cloud/src/pilotNext.ts`): the phase (running, week, day, last, over), the days it ends, closes, is deleted and the copies are gone, whether a request of theirs still waits for an answer (then it is not closed before one, at the latest 60 days after the ordinary day), its own invoices and the practice ones apart, the hours a month projected from its own finished invoices (null under five of them), what was tried, whether its agreement and its company check are on record (those stay seven years), its own requests and answers. |
| `POST /v1/pilot/next` | read | A pilot company only; a signed-in owner or CFO, never a key: `{ kind: go_on, want }` or `{ kind: talk }`, with `{ reach, contact, suits?, question? }`. Kept for the company, the contact sealed; the platform's owner answers in person. Nothing is mailed, bought or switched on. At most 5 a day a company (429 `pilot_asked`). |
| `POST /v1/pilot/answers` | read | A pilot company only; a signed-in owner or CFO, never a key: `{ miss?, missing?, quote_ok? }`: the three questions at the end, each optional. A quote is no unless they say yes, and a yes only means Purser may ask. |
| `GET /v1/pilot/deletion/{receipt}` | anyone | The deletion receipt of an ended pilot, by the address its owners were given: { state (open, closed or deleted), closed_on, deletes_after, deleted_on }. Days only: never whose. 404 for an unknown receipt. |
| `GET /v1/copies-elsewhere/{receipt}` | anyone | The answer about copies at other services after a person or a company was erased, by its address (a company gets it in the answer to leaving and, after a pilot, by e-mail; for a person the owner who erased them gets it and is asked to send it on): per place who asks for it, by which day, and what came of it ([data-subject-requests.md](privacy/data-subject-requests.md#copies-at-other-services)). `?lang=nl` for Dutch; a browser gets it as a page to read, without a script. Never whose; 404 for an unknown one. |
| `GET /v1/pilot/program` | read | A pilot company's pilot programme ([Sandbox mode](#sandbox-mode-the-pilot-sandbox), "The pilot programme"): whether it has started, its pace, the 100 invoices released against those due, the 30 days' timeline, Claude's reads against the allowance of 100 (and, when Claude does not read on this deployment, the names of what the operator sets, never a value), time saved (Purser's measured time against the manual baseline, labelled as an assumption), the fraud and duplicate cases stopped, and the newest releases. Reads only. Test money. |
| `POST /v1/pilot/program/start` | read | A pilot company only; a signed-in owner or CFO: `{ pace? }` (`realtime`, the default, or `10x`). Schedules the 100 generated invoices over 30 days, deterministic from the company's id; the first goes in at once. 409 `pilot_started` when it runs already; 403 `pilot_role` for a key or any other role, `not_pilot` for any other company. Nothing is paid by it. |
| `POST /v1/pilot/program/pace` | read | A pilot company only; a signed-in owner or CFO: `{ pace }`: `realtime` (30 days), `10x` (3 days) or `now` (the rest at once, over the next scheduled runs). The drip's clock never goes back. 409 `pilot_not_started` before the start. |
| `POST /v1/pilot/program/assumption` | read | A pilot company only; a signed-in owner or CFO: `{ manual_minutes }` (1 to 240): the minutes a person takes per invoice by hand, the baseline time saved is reckoned against. An assumption, shown as one (default 12). |
| `POST /v1/pilot/program/claude` | read | A pilot company only; a signed-in owner or CFO: `{ claude }` (`on` or `off`): the company's own say over Claude. Off: no invoice text and no security finding goes to Anthropic; Purser's parser and checks read every invoice, each marked as read by the parser with the reason. |
| `GET /v1/company/pages` | read | Which pages the console's menu shows (12 Dec 2026, `cloud/src/consolePages.ts`): `{ non_ap, chosen, pages }`. `non_ap`: the pages outside accounts payable (Receivables, Agents, Tokenisation), hidden by default for a pilot company and shown for every other; `chosen`: an owner set it. Only the menu: every route stays. Also in `GET /v1/me` as `pages`. |
| `POST /v1/company/pages` | admin | Show or hide the pages outside accounts payable in the console's menu: `{ non_ap: boolean }`. Their routes stay, and a link to one still opens it; the change is a security event (`console.pages_set`). |
| `GET /v1/sessions` | read | The signed-in person's active sessions (passkey and Google, Microsoft, GitHub or Apple sign-ins): when each began, until when, the browser and the network it came from; the current one marked. Never a token. A key gets 403. |
| `DELETE /v1/sessions/{id}` | read | End one of the signed-in person's sessions: its token stops at once, the others keep working. A security event (access.change). |
| `GET /v1/me` | read | Who is calling: the company, and the key's scopes or the person's role; `approves` (`cfo`, `owner_without_cfo` or null: why this person may approve); for the 72 hours after the last CFO was erased `approves_from`, and for an owner, or a CFO signed in with a linked account, `cfo_wait` (`{ until }`): only after an erasure that did not wait its own 72 hours; `frozen` (`{ since }` while the platform freeze stands, else null; never who set it or why: the console shows it as one line and turns its writing buttons off); the person behind the call, whether an owner has a passkey yet, and the company's inbox address once mail is routed (the console's first run uses these); `own_invoices`: whether the company's own invoices are taken in (`open`), or why not yet (the code of what is missing, such as `agreement_missing`; [agreement-gate.md](pilot/agreement-gate.md)). |
| `GET /v1/search` | read | Finds the company's own invoices (supplier, number, id or exact total), suppliers on file and payments by `q` (2 to 80 characters; % and _ are letters): at most six of each, newest first, with the console page each opens. 400 bad_query otherwise. Reads only. |
| `GET /v1/home` | read | The console's first screen, from the company's own rows: `weeks` (eight, each week's Monday: payments an agent made within its limits, `alone`, and those a person had to sign, `signed`, with integer cents) and `totals` in the currency most payments used (`other_currencies` names the rest); `held` (invoices of those weeks the checks held for a person: total, waiting now, paid later, and by reason: a finding's code); `terms` (the SHA-256 of the exact terms each waiting invoice's payment asks to sign); `stands` (where a payment somebody decided on stands, by invoice: signed, alone (Purser pays it within the limit, nobody signed), no_channel (signed, held until the approver lets it go), guard (held by Sentinel Guard), blocked (stopped after the decision, by the check in `stopped_by`), running (on its way) or unfinished; a line of a batch stands where its batch does; an invoice not in it still needs its signature); `paid` (the last five payments: settled says the bank confirmed it, signatures is passkey, or passkey,pq when a post-quantum signature over the same terms is in the audit log). Reads only. |
| `POST /v1/company` | admin | Change the company's display name (its address, the slug, stays) or the pages' language for everyone: `{ "name"?, "language"?: "nl" \| "en" }`. |
| `GET /v1/auth/oidc` | anyone | Which sign-in providers this cloud offers besides the passkey (`google`, `microsoft`, `github`, `apple`); a sign-in with one reads only. |
| `POST /v1/auth/oidc/{provider}/start` | anyone | Start signing in with a linked Google, Microsoft, GitHub or Apple account, to a company `{ tenant }` or to the one it is linked in `{}`, or accept an invite with it `{ invite, privacy_notice, replace }` (`replace: true` when it takes the place of an account of that provider linked before; without it 409 `replaces_link`): the provider's URL (state, nonce, PKCE where documented) and a browser secret. |
| `GET /v1/auth/oidc/{provider}/callback` | anyone | The provider's redirect: forwards the code and state to the console's fragment. Stores nothing. |
| `POST /v1/auth/oidc/apple/callback` | anyone | Apple's `form_post` redirect: forwards the code and state to the console's fragment. Stores nothing. |
| `POST /v1/auth/oidc/{provider}/finish` | anyone | Finish the sign-in `{ code, state, browser_secret }`: a read-only session for the person the account is linked to, idle and absolute ends as a passkey session's (`expires_in`, `absolute_expires_in`). |
| `GET /v1/me/identities` | read | The signed-in person's own linked sign-in accounts and the providers this cloud offers. Sessions only. |
| `POST /v1/me/identities/{provider}/start` | read | Link your own Google, Microsoft, GitHub or Apple account: signed in with your passkey, checked in the last five minutes. Sessions only. |
| `POST /v1/me/identities/{provider}/finish` | read | Finish linking `{ code, state, browser_secret }`, for the person who started it. |
| `DELETE /v1/me/identities/{provider}` | read | Unlink your own sign-in account: it signs you in no more, your other sessions end, and your open invites stop. |
| `POST /v1/me/ai-told` | read | The signed-in person read what the AI gets wrong: `{ "version" }` as `GET /v1/me` `ai_told_due` said it (24 Dec 2026, `cloud/src/aiTold.ts`). Kept once per version as their own security event; its date is in the access review and its CSV. `409 old_version` for another text; `403` for a key. Not having read it blocks nothing. |
| `POST /v1/me/language` | read | The signed-in person's own language for the pages: `{ "language": "nl" \| "en" \| null }` (null follows the company's). Sessions only. |
| `GET /v1/me/data` | read | The signed-in person's own data (GDPR Arts. 15 and 20, `cloud/src/personData.ts`), as a JSON download: everything the cloud holds with their name on it (account, access, linked sign-in accounts, passkeys' ids and dates, sessions, devices, invites, keys, feedback, their own security events, the newest 500, and the newest 200 of each other kind), with why it is kept, who receives it, how long and their rights (`?lang=nl` in Dutch). Never a secret or a whole key. A colleague's whole name, address or id is taken out of every text in it; what the person typed may still name someone in another way, and the file says so (`own_words`). The company's books are the company's (an owner's `GET /v1/export`). Sessions only; this company's rows only. |
| `POST /v1/me/name` | read | Correct the signed-in person's own display name (GDPR Art. 16): `{ "display_name": "…" }`. Written down with the change (`person.contact_corrected`) and told to every owner; whoever just got another name is no second person for a day. Never an erased person, never under a legal hold. Sessions only. |
| `GET /v1/invoices` | read | Supplier invoices; filter by status, due_from, due_to; paginated (limit, cursor). |
| `GET /v1/invoices/{id}` | read | One invoice, with its earlier versions. |
| `GET /v1/invoices/{id}/document` | read | The invoice's document, as received. |
| `GET /v1/vendors` | read | Suppliers; paginated. |
| `GET /v1/payments` | read | Payments; paginated. |
| `GET /v1/payments/{id}/evidence` | read | One agent payment's (a proposal's id, its invoice's or its transfer's) or agent card purchase's (its transaction id) dispute evidence pack, `purser.dispute-evidence/v1` ([evidence-for-disputes.md](evidence-for-disputes.md)): the mandate (the CFO's passkey signature over the exact terms with their hash and WebAuthn assertion, or the policy limit in force), what the agent did, the checks code ran with their verdicts and row hashes, the intent commitment of each agent run behind it (never the prompt) and the audit-chain position; signed with the company's audit key, Ed25519 and ML-DSA. `{ evidence }`; check it offline with `npm run verify-evidence -- <file> --trust <key>`. Another company's payment answers 404; 409 when no key can sign, or when the signed terms hold an unsalted hash of the payee's account (a bank file payment), which no pack carries. Read only; served by the company's engine. |
| `POST /v1/payments/{id}/evidence/reveal` | admin | The same pack with each agent run's intent opened: the salt and the prompt exactly as sent to the model (already redacted and minimised), which the verifier checks against the signed commitment. A signed-in owner after a fresh passkey assertion only (a step-up token: the minutes after sign-in do not count), never a key or another role; every owner is told first (`evidence.revealed`), and when they cannot be told nothing is revealed (503). 409 when no agent run committed an intent, or its prompt was erased. |
| `GET /v1/transactions` | read | The transactions register: every money movement on every rail, newest first; filter by rail, currency, from, to, reconciliation, moved; paginated (limit, cursor). |
| `GET /v1/transactions/summary` | read | Totals per currency (money that moved only) and the checks: unreconciled, without approval, without booking or proof; the same filters. |
| `GET /v1/transactions/export.csv` | read | The register as CSV, the same filters; one line per movement. |
| `GET /v1/transactions/{id}` | read | One movement, with its earlier versions. |
| `GET /v1/ledger/entries` | read | Ledger entries with their lines; filter by from, to; paginated. |
| `GET /v1/reports/{name}` | read | trial, pnl, balance, vat (?quarter=2026Q4), payables, receivables: computed from the ledger. |
| `GET /v1/agents` | read | The company's agents from its own records: job, Claude model as its runs recorded it, what each may and may not do, card limits as issued, rails, status and newest decisions with who decided. Read only. |
| `GET /v1/authority-map` | read | Who may pay what, per agent, as the runner last pushed it (`src/policy/authorityMap.ts`): what, rail, per payment, in all, from, to, when, under which grant and what needs the CFO; `{ authority_map: null }` before the first push. The console's Agents page shows it under each card. Read only. |
| `GET /v1/compliance` | read | The runner's compliance evidence in short, as it last pushed it (`src/compliance/evidence.ts` complianceSnapshot): for the last 30 days, per framework how many requirements have evidence in the ledger, a mapped control with no records, documentation only or a gap; per control its records; the gaps of the control map ([compliance/README.md](compliance/README.md)). Counts only; `{ compliance: null }` before the first push. The console's Company page shows it, folded, at its foot. Read only. |
| `GET /v1/treasury` | read | Cash & FX as the runner last pushed it (`src/treasury/cloudSnapshot.ts` moneyLoopSnapshot, `null` before the first push): cash per currency against the CFO's floors, the 13-week forecast (a forecast, not a promise of cash), the FX exposure with the advisor's decision per currency, and the conversions it filed for the CFO's passkey with their status. Test money. Read only: a conversion is approved with the CFO's passkey through the runner's approval flow, never here. The demo company has it seeded (`cloud/src/guest/moneyLoop.gen.ts`, `npm run cloud:money-loop-seed`). A sandbox company has no runner: before any push, its cash is built from the engine's test-money balances and its unpaid invoices (`source: "engine"`, `cloud/src/pilotTreasury.ts`): no floors, no receivables, no FX proposal, and an invoice held by Purser's checks listed as excluded, never as an outflow. |
| `GET /v1/receivables` | read | Receivables as the runner last pushed them: customer invoices by number and amount (no customer, contact or payer name), aged debtors per currency, the payments matched to them, the payments waiting for a person (held in suspense) and the reminder steps (drafts a person sends; their text stays on the runner). Test money. Read only. |
| `GET /v1/partner-rails` | read | T:0 at every payment (each settled payment's T:0 entry, GL account, cost centre, agent, terms hash; the reconcile check against the rails) and each agent's payment token (id and last four, mandate, status, uses, refusals); the company's own records, else the recorded sandbox run, labelled; whether Wallet passes are configured. |
| `GET /v1/agents/{id}/wallet-pass` | read | The agent card as an Apple Wallet pass (.pkpass): name, limits, the card's last four, status. 404 unless the owner configured passes. |
| `POST /v1/agents/{id}/wallet-pass/link` | read | A 5-minute link to that pass, for Safari's Add to Apple Wallet. |
| `GET /v1/wallet-pass/{link}` | anyone | The pass by that link (a MAC over company, agent and expiry); 404 when wrong, expired or not configured. |
| `POST /v1/agents/{id}/phone-card/link` | read | A 7-day link to a read-only view of the agent's card on a phone (`/card/{link}`: name, last four, limits, spent, status; no script, no way to act) and its QR as SVG. |
| `GET /v1/card-design` | read | The company's card design (colour, initials or a small logo, a preset per agent; cosmetic only) and whether this caller may save it. |
| `POST /v1/card-design` | admin | Saves that design; anything not valid is dropped (a logo is a PNG, JPEG or WebP of at most 48 KB). Never for the demo company. |
| `GET /v1/negotiation/recorded` | read | The Sourcing agent's recorded negotiation (written in advance, the CFO's rails checked now), turn by turn, for the Agents page. |
| `GET /v1/tokenisation` | read | Tokenisation as the records hold it: the invoice token on Alta testnet (mint, finance, settle), the agents' Airwallex cards and the Visa credential via Airi, each labelled as its record labels it. |
| `GET /v1/cards` | read | The agents' live Airwallex sandbox cards (test money): last four digits only, live status, limits against the CFO policy, newest authorizations with their ids; whether card actions are on (`awx_cards`) and today's caps. |
| `GET /v1/cards/scope` | anyone | Whether the sandbox key may use Airwallex Issuing: `ok`, `forbidden`, `no_key`, `no_gateway` or `unavailable`, with why in fixed codes (`why`: the gateway's code or `rpc_failed`; `http_status`; Airwallex's `awx_code`). One read a minute at most, for everyone; no card data. |
| `GET /v1/cards/edge/latest` | anyone | Purser's own recorded one-cent-over test at the Airwallex sandbox, never a company's (its owner's name is in the record): an agent's card at its limit L, then L + 0.01, with Airwallex's own answers (approved, or declined with its reason code), their ids and times. Sandbox, test money, the card's last four digits only; 404 before the first run. `npm run card-cent:record` writes it to docs/runs. |
| `POST /v1/cards/actions` | admin | A signed-in owner asks for a card action (`issue`, `freeze`, `unfreeze`, `limits`, `test`, `edge`: the limit, then one cent over): the exact action as signed text, its SHA-256 and the passkey challenge (that hash). Nothing is sent yet. |
| `POST /v1/cards/actions/{id}/sign` | admin | The owner's own passkey over the action's hash; the action then runs once at the Airwallex sandbox. The same signed action again answers its first result. |
| `GET /v1/airwallex-live/{view}` | read | The live Airwallex tab, read-only, from the Airwallex sandbox (test money). Purser Cloud holds no Airwallex key: it asks the site Worker's gateway (`AWX_READ`, a service binding to kit11's `AwxRead` entrypoint; `worker/src/awxRead.ts`), which alone calls `api.sandbox.airwallex.com`, by a fixed list of GETs (and the login). The account is shared by every test company, so only rows of Purser's own recorded runs leave the gateway (`src/airwallex/ownRecords.ts`); the others are a count, and `balances` gives no amount. Views: `balances`, `accounts`, `financial`, `rates`, `transfers`, `beneficiaries`, `issuing`, `calls`, `reconcile` (Purser's ledger of the recorded awx-1 run against Airwallex's financial transactions, to the cent), `events` (the webhooks Airwallex sent the site, signature verified only, the last 50: type, Airwallex object id and time, nothing else; `worker/src/awxEvents.ts`). Each answer says when Airwallex was read, or why the sandbox is unavailable. Kept 45 s for everyone; capped per visitor here and for all visitors in the gateway. |
| `GET /v1/books/bookings` | read | For each supplier invoice, the ledger entries that book it (its accrual and its payment). |
| `GET /v1/books/invoices/{id}/journal` | read | The ledger entries that book one supplier invoice, with their lines. |
| `GET /v1/dashboard` | read | The start screen in one answer, every figure counted from the company's own rows: cash in and out by day, spend by who started it, approvals per week, invoices by state, and the newest decisions in words. |
| `GET /v1/insights` | read | Payables at a glance: open, due, overdue, waiting, blocked, spend per supplier. |
| `POST /v1/agents/passports/draft` | read | Agent passports (12 Dec, `cloud/src/agentPassRoutes.ts`, [security/agent-passport.md](security/agent-passport.md)): the CFO, signed in (a key, or another role, is refused, 403), asks for an agent's passport: the agent's own public key, the limits per payment, day and month in integer cents, payees and categories, how many days (1 to 90) and which of the CFO's own passkeys signs. The answer is the body, its SHA-256 and the challenge, SHA-256("purser/agent-passport/v1" ‖ hash): never a payment approval. Stores nothing. |
| `POST /v1/agents/passports` | read | Issues it: the body (a draft from the last 15 minutes) and the CFO's passkey assertion over the challenge the page works out from that body, checked against this signed-in CFO's own enrolled passkey; the company signs it (Ed25519 + ML-DSA-65) and keeps it. One changed cent and the assertion no longer matches. |
| `GET /v1/agents/passports` | read | The company's passports: id, SHA-256, agent, limits, validity, who issued it, whether revoked. |
| `GET /v1/agents/passports/{id}/activity` | read | One passport's agent-to-agent activity (13 Dec 2026, for the console's Passports & asks): its reserved spends with who allowed each (passport or the CFO's passkey) and the address of its signed receipt, its asks and how each was decided, today's and this month's counter, and its KYA card's address. Refused spend checks are not kept. Another company's passport: 404. |
| `POST /v1/agents/passports/{id}/revoke` | read | An owner or the CFO, signed in, revokes a passport for good: every spend check after is refused and its KYA card says revoked. |
| `GET /v1/agents/trust` | anyone | What a verifier pins for one company's agents (`?company=<address>`): the company's agent keys and its CFO passkeys (COSE, with their site). Public keys only. |
| `GET /v1/kya/{company}/{sha256}` | anyone | Know Your Agent: the company's signed card for one passport, found by the passport's SHA-256: the agent, its owner, the passport's status, currency, per-payment limit and end, and its record. |
| `POST /v1/agents/spend-check` | anyone | A receiver asks whether an agent's signed request is within its passport, for exactly what it charges. Within: reserved once on Purser's one counter for the passport (`cloud/src/agentPass.ts`, one D1 transaction), with what is left. Over a limit: `needs_cfo`, the CFO signs the exact terms on Purser. Refused with a code otherwise (revoked, expired, another charge, stale, replayed, payee or category not allowed). At most 60 checks a minute per passport and caller (`rate_limited`): junk from one caller never blocks the agent's other receivers. Purser Cloud checked the CFO's passkey when the passport was issued; on each check it reads the passport from the company's own rows and checks the company's signature again, and that the CFO's passkey is still enrolled. The emergency stop refuses it, also one the company's own runner reported with its last sync; when that runner has not reported for an hour the answer adds `stop_unknown`, in words. |
| `POST /v1/agents/delegations` | anyone | Delegation (20 Dec 2026, `src/agentpass/delegation.ts`, [security/agent-passport.md](security/agent-passport.md)): a sub-agent's chain of 1 to 3 sub-passports registered under one of the company's passports. Each link is signed by the agent above it and is no wider than its parent (limits, currency, payees, categories, validity, action scopes), or it is refused by the field's name (`widened`). At most 50 under one passport; 30 a minute per caller. |
| `GET /v1/agents/delegations` | read | The company's registered sub-passports, with their status (revoked when the link or a passport above it was revoked). |
| `POST /v1/agents/delegations/{sha256}/revoke` | read | An owner or the CFO, signed in, revokes a sub-passport for good: it and every link below it are refused from then on. |
| `POST /v1/agents/permission-check` | anyone | Whether an agent (or a sub-agent, with its chain) holds a non-money action scope such as `read:invoices` or `propose:payment`, from its own signed request (`purser.agent-action/v1`). Never approves a payment: no scope names a money verb. Refused under the emergency stop. |
| `GET /v1/agents/vc` | anyone | One passport as a W3C Verifiable Credential (VC Data Model 2.0, `?company=&passport_sha256=`), with its entry in the company's Bitstring Status List. Issued by the company's DID, with two proofs: Purser's own (cryptosuite `purser-ed25519-mldsa65-2026`, not a registered Data Integrity suite; Purser's verifier requires it) and the standard W3C `eddsa-jcs-2022` by the same key's Ed25519 half, which an off-the-shelf verifier checks ([security/agent-passport.md](security/agent-passport.md)). |
| `GET /v1/agents/status-list` | anyone | The company's Bitstring Status List of revoked passports and sub-passports (`?company=`), issued by the company's DID and signed by it twice (Purser's Ed25519 + ML-DSA-65, and the standard eddsa-jcs-2022), valid ten minutes. |
| `GET /companies/{company}/did.json` | anyone | The company's did:web document (`did:web:<host>:companies:<company>`), the issuer of its agents' credentials: each agent key's Ed25519 half as a Multikey under `assertionMethod` (what the credentials' eddsa-jcs-2022 proofs name) its ML-DSA-65 half as a JsonWebKey (kty AKP), and their composite (`PurserCompositeKey2026`, no key material) which Purser's own proof names. Public keys only, cacheable five minutes, at most 60 a minute per caller. |
| `GET /v1/agents/verify` | anyone | The passport verifier page: paste a passport or its credential; no sign-in. |
| `POST /v1/agents/verify` | anyone | The verifier page's check: who authorized the passport, what it may do, when it ends, its chain and whether it is revoked. Nothing pasted is kept; 30 a minute per caller. |
| `GET /v1/agents/receipts` | anyone | Agent-to-agent receipts: the paying company's signed receipt for one reserved spend (`?company=&passport_sha256=&request_sha256=`): payer passport and agent, payee, amount, currency, the request's SHA-256 as the terms, the spend's id, and who allowed it (`passport` or `cfo_passkey`). Signed with the company's composite key; check it against `GET /v1/agents/trust`. It says the spend was reserved within the company's controls, not that a merchant was paid. At most 60 a minute per caller. Also the A2A skill `agent_receipt`. |
| `POST /v1/agents/a2a` | anyone | A2A task messaging (JSON-RPC 2.0, protocol 0.3, `message/send`): another agent names a skill in a data part (`agent_spend_check`, `agent_kya`, `agent_trust`, `agent_receipt`, `agent_ap2_mandate`: the passport as Google AP2's open mandate, in Purser's view) and gets the same answer as the route, as a data part of Purser's message. The agent card lists it (`additionalInterfaces`). It keeps no task: `tasks/get` and `tasks/cancel` are `-32001`, streaming `-32004`, push `-32003`. Nothing here approves a payment. |
| `POST /v1/a2a` | read | A2A for a supplier's agent (21 Dec 2026, [integrations/a2a.md](integrations/a2a.md), `cloud/src/a2aCounterparty.ts`): its supplier agent key only, and that key calls nothing else. `message/send` `invoice_submit` files the supplier's own invoice (zod-parsed untrusted data, test IBANs, a sandbox or pilot company, once per `messageId`) as an A2A Task; `tasks/get` or `invoice_status` reads how it stands (`processing` until paid or rejected; integer cents; never a check's outcome or the CFO's limit; after a lost answer the same message again adopts the invoice, files nothing more; per supplier at most 10 a day and a quarter of the allowance, all suppliers half, else `-32000` `not_taken`), only for the key's own supplier at its own company (another's is `-32001`); `tasks/cancel` is `-32002`; `agent/getAuthenticatedExtendedCard` names whom the key speaks for; any public skill of `POST /v1/agents/a2a` too. Nothing here approves, proposes or pays. |
| `POST /v1/a2a/counterparties` | admin | An owner, signed in, with a fresh passkey assertion (a key is refused): a supplier's agent key bound to one supplier's exact name in NFC (`{ supplier_name, expires_in_days? }`, at most 90 days, the read scope; 409 `binding_taken` when the binding is another name's), a sandbox or pilot company only. Shown once; revoked with `DELETE /v1/keys/{id}`. |
| `GET /v1/a2a/counterparties` | read | The company's supplier agent keys (never their secrets) and how many A2A tasks each supplier started. |
| `GET /v1/agents/asks` | read | An agent's spend over its passport is kept as an ask for the CFO (one per request) and the company's alert targets are told: the passport, the request's SHA-256, payee, amount, currency, why it is over, status and who decided. |
| `POST /v1/agents/asks/{id}/approve` | read | The CFO, signed in, approves one ask with the passkey over SHA-256("purser/approve/v1" ‖ the request's SHA-256): Purser's approval tag, over exactly that request. A second, different person (an owner or another CFO) always approves it too; two accounts under one name are one person (403 `same_person`). Since 24 Dec 2026 both were here, with that passkey, role and name, for a day before the first approval (409 `first_new`, `too_new`, `asker_new`, `asker_renamed`: `cloud/src/deciders.ts`); a test company of the hands-on demo is exempt from the day. The agent's same request then goes once (`cfo_approved`, its nonce reserved; the day's and month's totals are not raised). Refused under the emergency stop. |
| `POST /v1/agents/asks/{id}/reject` | read | An owner or the CFO, signed in, rejects a waiting ask: the request is never accepted. |
| `POST /v1/pilot/start` | anyone | The pilot in 5 minutes (a trial: sandbox, test money, 7 days, then erased): { ticket (from the site's sign-in), company, limit_cents (EUR 50.00 to 5,000.00, in whole euros: the most Purser's agents may pay alone, set once), claude? (false: Purser's parser alone, nothing sent to Anthropic), terms_accepted? (the SHA-256 of the terms, while they are live), resume? }. Answers 201 { tenant, session, visitor_token, expires_at, session_expires_at, company, limit, reader, resumed }; 401 { code: ticket } for a ticket that is missing, tampered or expired; 409 { code: pilot_exists } for a second trial of the same person (resume: true continues it); 429 { code: limit } over a limit per address, person or day; 503 while the switch pilot_five is off. |
| `GET /v1/pilot/state` | read | The trial's state (a trial company's session): its company, limit, reader, and each of the visitor's invoices as Purser read and decided it (would pay, needs you, held, with why in plain words), and the test copies with their signature and the one-cent change's outcome. Test money only. |
| `POST /v1/pilot/reader` | admin | Read the trial's invoices with Claude or with Purser's parser alone: { claude: boolean }, while nothing is filed yet (409 after). Answers { reader }. |
| `POST /v1/pilot/standin` | admin | A test copy of one of the trial's invoices: { invoice_id }. The same amount, currency, due date and reference, re-filed for a supplier on file with a published test IBAN, so it can be signed in the sandbox (a real IBAN is never paid). It is an ordinary invoice: pay, approve with the passkey and pay go through the engine's own routes. Answers { standin, original_id, due_date_moved, again }. |
| `POST /v1/pilot/share` | admin | A read-only link to the trial's report until the trial ends (signed; no PDF, IBAN, supplier name, invoice number or e-mail in it; deleted with the trial). A new link replaces the one before. Answers { path, expires_at }. |
| `POST /v1/pilot/delete` | admin | Delete the trial now: { confirm: "delete" }. Its engine, documents, rows and shared report are erased; its sessions answer 410 from then on. Answers { deleted: true }; under a legal hold the trial is closed and nothing is erased: { deleted: false, closed: true, kept: "legal_hold", message }. |
| `GET /v1/try/agents` | read | The hands-on demo's agent to agent (12 Dec 2026, `cloud/src/try/agentsDemo.ts`), in a visitor's own test company only (any other caller: 403 `try_only`): the demo's agent, shop and limits, its passport, its asks and the company's signed Know Your Agent card for it. Reads only. |
| `POST /v1/try/agents/passport/draft` | read | `{ credential_id, x, y }`: the visitor's new P-256 passkey, stored as the test company's test CFO's ("Test CFO (you)"), and the passport `draft()` makes for the demo's agent (EUR 50.00 a payment, 150.00 a day, 500.00 a month, one day). 409 `already_issued` while one is valid; 10 a company. |
| `POST /v1/try/agents/passport` | read | `{ body, assertion }` through `issue()`: that passkey over the passport challenge, then the company signs. A refused signature removes the passkey stored with the draft. |
| `POST /v1/try/agents/pay` | read | `{ kind: within \| over }`: the demo's agent (its key derived for this test company only, never stored or sent) signs a new request to the demo's shop, and the shop asks over A2A (`a2a()`, `agent_spend_check`): within, reserved once; over, `needs_cfo` with the ask. 40 a company with the next route. |
| `POST /v1/try/agents/pay/again` | read | `{ request, signature }`: exactly that signed request again, over A2A: `replayed` once reserved, `cfo_approved` once two people approved it. |
| `POST /v1/try/agents/asks/{id}/approve` | read | `{ as: cfo, credential_id, assertion }` through `approveAsk()`: the test CFO's passkey first. `as: second` is refused here (403 `second_elsewhere`): since 13 Dec 2026 the second approval comes from another browser session (the next routes). Under the test company's CFO-alone rule (`POST /v1/try/agents/rule`) the CFO's one signature completes the ask, recorded as the CFO alone. 20 a company. |
| `POST /v1/try/agents/asks/{id}/invite` | read | `{}` once the test CFO approved (409 `cfo_first` before): a one-time invite for the second approver, 10 minutes, kept as its SHA-256 only and bound to the test company and the ask: `{ url, qr, expires_at, approver }`, `/try#second=<company>.<ask>.<token>`. A new invite ends the earlier one. Sets `__Host-purser_try_cfo` (HttpOnly, its SHA-256 kept with the invite): that browser cannot open the invite. 20 a company. |
| `POST /v1/try/second/open` | anyone | `{ tenant, ask_id, invite }` from another browser session: opens the invite once (410 `invite_used`, `invite_expired`; 404 `invite_unknown`) and answers a second session's secret (10 minutes, kept as its SHA-256 only) and the ask. Refused from the test CFO's session (403 `same_session`) or the browser that made the invite (403 `same_browser`). 30 a minute per address. |
| `POST /v1/try/second/approve` | anyone | `{ tenant, ask_id, session, credential_id, x, y, assertion }`: that session's own new passkey signs the ask through `approveAsk()` (four eyes: a different person signs second). Refused: the test CFO's passkey (403 `cfo_passkey`, by its id or its public key), a passkey that signed before (409 `passkey_used`), a missing or wrong session (401 `second_session`), a used or ended one (410), the CFO's session or browser (403). It proves another browser session and another passkey, not another human: in a real company the second approver is a separate, signed-in person. |
| `POST /v1/try/agents/rule` | read | `{ asks: cfo_alone }`: for a visitor with no second device, this test company's rule becomes "the CFO alone approves asks" (recorded with its time and the visitor; the page says "This test company now needs only the CFO; a real company sets two people"). Only a test company of the hands-on demo; every other company's asks always need two people (`approveAsk` refuses the CFO alone anywhere else, 403 `four_eyes`). |
| `GET /v1/shadow/decisions` | read | Shadow mode (12 Dec, `cloud/src/valueRoutes.ts`): for the newest invoices Purser read (at most 200, `more` beyond), what Purser would have decided (payable within the CFO's limit, held for review by its checks, or needs the CFO's signature, with why) beside what the company did, and whether they agree. Agreement counts only where a person decided: in the company's own process (a mark or its payments file, below) or in Purser (the CFO signed, a person rejected or released a hold). Purser's own hold, an invoice waiting and Purser's code paying within the limit are `pending` ("no person decided yet"), never agreement. Each item's `group` (`yours`, or `practice`: an invoice Purser generated); the counts, per group too; `checks`, the checks' figures defined once in `cloud/src/pilotFigures.ts` (held for review, stopped as fraud or duplicate, new supplier, other; the same as `GET /v1/pilot/program`'s); the payments file's rows matched; the limit to pay alone the company's authority map states. Nothing is paid or approved by it. |
| `POST /v1/shadow/marks` | ap | What the company did with one invoice in its own process, from a signed-in person (session only: a key is refused, 403; no fresh passkey: it records what happened, it moves no money): `{ invoice_id, did }` (`paid`, `would_pay` or `rejected`); one per invoice, a new one replaces it. 404 `not_found` for an invoice not in the company's records; 409 `marks_full` past 1,000 marks and payments. It pays, approves and releases nothing. |
| `GET /v1/finder` | read | The Finder ([finder.md](finder.md)): what the company's own invoices say together: a price that went up, the same thing billed twice, an early payment discount, a credit never used, an invoice that should be here, a renewal; each with its invoices and, when not certain, why; `money`: what a person confirmed and what is open, integer cents per currency, a year and once apart. It changes no invoice, check or proposal |
| `POST /v1/finder/answers` | ap | A signed-in person's answer to one finding (session only: a key is refused, 403): `{ id, answer }` (`right`, `wrong` or `open`, which takes it back). The amount is the server's own; it pays, approves, holds and releases nothing |
| `POST /v1/shadow/import` | ap | The company's payments file, from a signed-in person (session only: a key is refused, 403; no fresh passkey: it records what happened, it moves no money): `{ csv }` (at most 200 KB) with the columns `invoice_no`, `amount` and `date` (YYYY-MM-DD), a comma or a semicolon between cells. Each row is recorded as paid in the company's own process (integer cents) and matched to an invoice by its number in Shadow mode; a row seen before is not added again. A file with a row that does not read is refused whole (400, the rows named). |
| `GET /v1/approvals/register` | read | The approvals register: every approval and signature decision in the company's audit log (approved, rejected, first of two signatures or keys, within the CFO's limit by code, signed too late), newest first: who, when, the method, the terms' SHA-256, the amount in integer cents and its invoice, the outcome, the audit row's number and hash. `limit` (1 to 200) and `before` (an audit row's number) page it. The console exports it as CSV in the browser. |
| `GET /v1/suppliers/summary` | read | The suppliers from the company's suppliers on file, its own supplier list and its invoices: invoice count (held and paid among them), totals per currency in integer cents, the last invoice, the status on file (or `on_your_list`, or `not_on_file`), and for a listed one its country, the account's last four and whether the last invoice's account matches it (by the account's hash when both have one, else its last four); most recent first, at most 200; `q` searches by name. |
| `POST /v1/suppliers/import` | ap | The company's supplier list, from a signed-in person with a fresh passkey assertion (`x-purser-step-up`; session only: a key is refused, 403): `{ csv }` (at most 200 KB) with the columns `name`, `iban` and `country`: a full IBAN, checked by its check digits and kept only as its last four and the account's SHA-256 (hashed as `src/payouts/routes.ts` `accountKey` and `src/agents/invoice.ts` `ibanSha` do), or its last four; the country may come from the IBAN. A name already listed with the same account is left as it is; another account or country for a listed name is refused, never overwritten (a changed bank account is checked and called back on its own page). Over-long names and a country that is not the IBAN's are refused, not cut. A file with a row that does not read is refused whole; an error never repeats an IBAN. The summary says who listed a supplier and when. **On the list is not on file:** a new supplier's first invoice still waits for a person's check of its bank details and the CFO's passkey over the new payee (`src/ap/vendors.ts`); nothing is paid, approved or added at the bank by it. |
| `GET /v1/books/codes` | read | The company's own ledger accounts, cost centres and VAT codes, which of Purser's each stands for, and the bills that need a code ([book-codes.md](book-codes.md)); with `?only=codes` the codes alone. |
| `POST /v1/books/codes` | books | Save one kind of those codes as a whole, from a signed-in owner, accountant or AP clerk (session only: a key is refused, 403): `{ kind, codes, map }`. A wrong row refuses all of it. |
| `POST /v1/books/codes/import` | books | The same from a CSV (session only): `{ kind, csv }`, at most 200 KB. Codes are added or renamed; none is taken away. |
| `GET /v1/engine/invoices/{id}/booking` | read | How a bill is booked, the country of the supplier's VAT id, the month a change would land in, and every booking before it with who and why. |
| `POST /v1/engine/invoices/{id}/booking` | books | Change how a bill is booked (session only): `{ reason, lines: [{ line_no, account, own_account, cost_centre, vat_code, dutch_vat? }], from_bill? }`. A Dutch VAT code needs `dutch_vat: true` when the supplier's VAT id is not Dutch or was not read. No amount, no payee, no approval; a closed month stays closed. |
| `GET /v1/pq` | read | Post-quantum (12 Dec, `cloud/src/pqStatus.ts`; the console's Post-quantum page under Settings): what protects the company and how, from its own records: sign-in passkeys, approval signatures and their post-quantum leg, the runner's sync channel, the data keys' wrapping, the export manifests' signatures, the webhooks' signatures, the engine's audit checkpoints and the security-event checkpoints; each `{ id, state, now, from, count?, since?, key_id? }` with `state` one of `hybrid`, `partial`, `classical`, `off`, `broken`, and `counts` per state. Reads only. |
| `GET /v1/pq/keys` | read | The company's public keys to pin (12 Dec): `export_manifest` and `security_checkpoint` (each Ed25519 + ML-DSA-65: `scheme`, `key_id`, `ed25519`, `ml_dsa_65`, base64url) and `webhook` (ML-DSA-65: `kid`, `public_key`), with the FIPS 204 context of each; null where this cloud has no signing secret; `previous`, the same set under the keys before (during the secret's rotation, and once the ML-DSA half has a secret of its own; else null); `hand_over`, since that second secret, the key before's signed word for the new one (`purser.key-hand-over/v1`, both signatures, context `purser.cloud-key-hand-over/v1`; else null). `npm run verify-cloud-export -- <manifest> --keys <this file>` checks an export with them; the webhook's `x-purser-signature-pq` is ML-DSA-65 over `${t}.${body}`. Public keys only. |
| `GET /v1/documents/{sha256}` | read | A document the company holds, by its SHA-256 (the export lists them). |
| `POST /v1/sync` | sync | The runner's push: vendors, invoices, documents, payments, the transactions register, ledger entries, audit rows (money in from customers by invoice number and amount: no customer or payer name, e-mail address or account), the authority map (a snapshot under a strict schema, at most 128 KB; the newest per company is kept), the compliance evidence in short (counts only, strict schema, at most 64 KB; the newest per company is kept), the money loop in short (cash, the forecast, FX and the receivables by number and amount; no customer or payer name; strict schema: the runner's own texts only in their own shape, a payment's reference refused with an IBAN-shaped word or an e-mail address in it; at most 256 KB; the newest per company is kept). Idempotent. Never passkeys. 409 `engine_writes_books` for a company whose books its engine here writes. |
| `GET /v1/sync/state` | sync | Where the cloud's copy stands: the heads of the audit and ledger chains, and the documents it holds. |
| `POST /v1/runner/key` | sync | The runner renews the key it calls with: `{ next_secret_sha256 }`, the SHA-256 of a secret it made itself. Only a key with the sync scope (and at most read) that has a runner's own key pinned to it, and signed by that one. Nothing changes until the first request with the next secret: that one takes the present one's place, and the key lives 90 days more ([key-management.md](security/key-management.md#rotation)). |
| `POST /v1/runner/ended` | sync | What was ended on the company's own runner, kept outside its machine: `{ ledger, lines }`, ids, hashes and times only. Only ever added to; a line that differs from the one kept, or leaves a gap, is refused (409). |
| `GET /v1/runner/ended` | sync | That list as kept, for a runner that starts on a new machine: `?ledger=` and `?after=` (the number of the last line it has), at most 1,000 lines an answer. |
| `GET /v1/runner/taken-back` | sync | What an owner took back here, for the list the runner signs for the approval notaries: `{ enrolled, revocations, withdrawn }`: the laptops reported lost with their notary keys, and the withdrawn measurements ([approval-notary.md](security/approval-notary.md#the-trust-list)). |
| `POST /v1/keys/{id}/pq-channel` | admin | Pin a runner's hybrid public key (Ed25519 and ML-DSA-65, base64url: `{ ed25519, ml_dsa_65 }`) to one of the company's sync keys, once. From then on every request with that key to a sync route carries the runner's proof (`x-purser-pq-channel`). A new runner key means a new API key. |
| `GET /v1/security/sync-pq` | admin | Whether the company requires the runner's post-quantum proof on every sync request (`required: true` for every company made from 4 Dec 2026). |
| `POST /v1/security/sync-pq` | admin | Require the runner's post-quantum sync proof, or stop requiring it: `{ required }`. Requiring it is a tightening any admin may make; stopping is a loosening only a signed-in owner makes, with a fresh passkey check. |
| `GET /v1/security/ip-allowlist` | admin | The networks the company's API keys may call from: `{ cidrs, enforced }`; `[]` when none is set (5 Dec, controls A8). |
| `POST /v1/security/ip-allowlist` | admin | Set them: `{ cidrs }`, at most 50 IPv4 or IPv6 addresses or CIDR ranges, none wider than /8 (/32 for IPv6); `[]` clears it. Set, a call with any of the company's keys from another address, or with none, is refused (`403 ip_not_allowed`), fail closed. A signed-in owner after a fresh passkey assertion; never a key. |
| `GET /v1/security/passkey-aaguids` | admin | The models of authenticator the company enrols approval keys from: `{ aaguids, enforced }`; `[]` when none is set (12 Dec, P08-006; `cloud/src/passkeyAaguid.ts`). |
| `POST /v1/security/passkey-aaguids` | admin | Set them: `{ aaguids }`, at most 32 AAGUIDs, never the all-zero one; `[]` clears it. Set, a new approval passkey (`POST /v1/engine/passkey/finish`) or security key (`POST /v1/engine/security-key/finish`) whose registration states another AAGUID, or none readable, is refused (`403 aaguid_not_allowed`) before the engine sees it and every owner is told; a list that cannot be read refuses every enrolment (`403 aaguid_allowlist_unreadable`). Keys already active stay. A signed-in owner after a fresh passkey assertion only; never a key. The AAGUID is the authenticator's own claim (attestation none): the list keeps honest devices of the wrong kind out and proves nothing against a forged claim (docs/security/pq-passkey.md). |
| `GET /v1/waiting` | read | What one person made less strict and that waits a day, or for a second person (24 Dec 2026): settings and signed payment rules, and the removal of a CFO (`kind: removal`, 72 hours, nobody starts it sooner), each with when it starts, who asked, the statement a second person signs, and `why_not` for a reader who may not start it: `own_change`, `too_new` (they, their passkey or their name are here for less than a day before it was asked), `asker_renamed` or `asker_new` (who asked was here for less than a day). A signed-in owner or the CFO only; never a key |
| `POST /v1/waiting/{id}/confirm` | read | Start it now: another owner's or the CFO's own passkey over that statement (`{ credential_id, assertion }`, tag `purser/second-person/v1`, so no sign-in or approval passes as it); never who asked, or an account with their name then or now (409 `own_change`), never a key. Only someone who already decided here, with that same passkey, a day before the change was asked for: a new account, a new passkey on an old account, a new role, a colleague let back in or renamed get 409 `too_new`; when who asked got another name since a day before asking, everyone gets 409 `asker_renamed`; when who asked had a new account, role or passkey themselves, or a rule was signed with a new approval passkey, everyone gets 409 `asker_new`; and the change waits its day |
| `POST /v1/waiting/{id}/stop` | read | Stop it: it never starts. Any signed-in owner or the CFO, however new, also who asked; never a key. Every owner and CFO is told when a change waits, starts, is stopped or is dropped; one that nobody could be told of is not started |
| `GET /v1/changes` | admin | Changes an API key proposed (5 Dec, controls A4f): a key, a person, an invite, an erasure. Each waits a day at most for an owner. |
| `GET /v1/incident` | read | What Purser told your company about a data leak that touched your data, newest version of each: what happened, which data and how much, what is unknown, what you must do. For the owner, CFO or accountant, signed in; a key is refused. `in_records`: what Purser told it by e-mail only, by number and time; the words stand in `GET /v1/incidents`. Both empty when nothing was. |
| `GET /v1/incident/{id}/register.csv` | read | One such leak as a file for your own register of data breaches (?lang=nl or en): the facts from Purser, and marked places for what only your company can write. |
| `POST /v1/changes/{id}/challenge` | admin | The passkey challenge that confirms this change and no other: derived from the change's id and its MAC, one use, five minutes. A signed-in owner; never a key. |
| `POST /v1/changes/{id}/confirm` | admin | Confirm one: a signed-in owner's own passkey assertion over that change's challenge (`{ challenge_id, credential_id, assertion }`), so one assertion confirms one change; never a key. It runs once, as that owner, with the body that was proposed; a key it makes stays the proposing key's child (its scope and expiry at most, revoked with it); the route's own answer (a key's secret, an invite link) goes to that owner. 409 when it was confirmed, refused, expired or tampered, its key was revoked, or the assertion was for another change. |
| `POST /v1/changes/{id}/reject` | admin | Refuse one: any owner, or the key that proposed it. It runs never. |
| `GET /v1/mail/forwarding-confirmations` | admin | Gmail's forwarding confirmation codes that reached the company's address in the last seven days (code and Gmail address only), for setting up forwarding ([email-forwarding.md](integrations/email-forwarding.md)). |
| `GET /v1/mail/no-invoice` | ap | Mails that brought no invoice, or left a file out, until a person says what they were: the state, a code for the reason, how many files were left. A signed-in person only, never a key ([mailLeft.ts](../cloud/src/mailLeft.ts)). |
| `GET /v1/mail/{id}/summary` | ap | One of those mails, read from the stored (encrypted) message when asked: sender, subject, files with their reason, and its web links as text. The same people. |
| `POST /v1/mail/{id}/settle` | ap | `{ as }`: `uploaded` or `not_invoice`. The mail leaves the list; who said so and when is kept. |
| `GET /v1/mail` | sync | Inbound e-mail waiting for the runner; paginated (limit, cursor). |
| `GET /v1/mail/{id}/raw` | sync | One inbound e-mail, raw (RFC 822). |
| `POST /v1/mail/{id}/done` | sync | The runner filed (done) or refused an inbound e-mail. |
| `GET /v1/audit/checkpoint-keys` | read | The public keys (Ed25519, raw, base64url) that sign the company's audit checkpoints in Purser Cloud's engine, with each key id and when it was first seen, the current key and the latest checkpoint's number. With the `audit.checkpoint` events its signed webhook receives, enough to check the ledger outside Purser. |
| `GET /v1/security/events` | admin | What happened to the company's access: owner recoveries issued and completed, staged exports made and downloaded (newest last); the newest 200 at most (`limit`, up to 200), `more: true` when older ones were left out; `before` (the `at` of the oldest held) reads the ones before. |
| `GET /v1/security/posture` | admin | Purser Security's command centre ([security/README.md](../security/README.md)): Purser Sentinel's design and operation scores, each security layer's status as its evidence gives it, the drift alarms and the advisor's advice ([docs/security/sentinel.md](security/sentinel.md)); each defence layer's score and status under one rule, the open findings with their evidence and who approves each proposal, the CBOM's post-quantum coverage and Purser Sentinel's latest briefing, as recorded in the repository, with this company's runtime layer scored now from its own signals. A signed-in owner only (a key, even with admin, is refused); it changes nothing. |
| `GET /v1/security/posture/device` | read | Purser Sentinel's posture for the workstation's Purser Cloud app: what `GET /v1/security/posture` answers, read with a Sentinel posture key, which reads this and nothing else (every other route refuses it with 403), for its own company only; or by a signed-in owner. It changes nothing. |
| `POST /v1/security/device-attest-keys` | admin | Make a device-attest key for one Purser OS laptop's attestation timer: `{ device, name, expires_in_days? }` (at most 90 days). Read scope, bound to that device: it calls that device's `POST /v1/engine/notary/devices/{device}/nonce` and `.../attest` and nothing else (every other route, and every other device, refuses it with 403), and those two routes take no other caller. A signed-in owner after a fresh passkey assertion (`x-purser-step-up`), never a key; 409 for a device a lost-laptop report named; recorded in the security events and told to every owner. A lost-laptop report for the device revokes it. Returned once; revoked with `DELETE /v1/keys/{id}`. |
| `POST /v1/security/device-read-keys` | admin | Make a reading key for one Purser OS laptop: `{ device, name, expires_in_days? }` (at most 90 days). The desk reads the money agents' decisions, the payments that wait and the books with it: the reading tools at `POST /mcp`, `GET /v1/engine/proposals/{id}/terms`, `GET /v1/security/device-attestation` and `GET /v1/pilot/progress`, nothing else, this company only; it never approves, pays, proposes or changes anything. A signed-in owner after a fresh passkey assertion, never a key; 409 for a laptop reported lost, whose report revokes the key; every owner is told; returned once; revoked with `DELETE /v1/keys/{id}` |
| `GET /v1/security/device-attestation` | read | The last attestation of the laptop that asks, for its own desk (X-591-053): `{ device, as_of, pinned, latest, counts_now, reported_lost }`, the engine's own verdict on its TPM quote. That laptop's own reading key only (`POST /v1/security/device-read-keys`); an owner reads every laptop at `GET /v1/engine/notary/devices` |
| `POST /v1/security/posture-keys` | admin | Make a Sentinel posture key: `{ name, expires_in_days? }` (at most 90 days). Read scope, this one route, this company; never writes, pays, approves or reads anything else. A signed-in owner after a fresh passkey assertion (`x-purser-step-up`), never a key; recorded in the security events and told to every owner. Returned once; revoked with `DELETE /v1/keys/{id}`. |
| `POST /v1/security/auditor-keys` | admin | Make an external auditor key: `{ name, expires_in_days? }` (at most 30 days, the default). Read scope, the /v1 read API (GETs) only, this company; never writes, proposes, pays, exports everything or makes a key; ends by itself. A signed-in owner with a fresh passkey assertion; every owner told; shown once. |
| `GET /v1/security/signals` | admin | This company's runtime signals as `purser.runtime-signals/v1`: failed passkey attempts, canary trips, structuring holds, webhook signatures that failed, rate-limit hits and integrity alarms in the window (`?hours=`, 24 by default, at most 168). An aggregate with no address, person or detail; never another company's. A signed-in owner only; `npm run purser-security -- --signals <file>` reads it. |
| `GET /v1/security/key-use` | admin | How often each approval key of the company signed and its data keys were opened, per key and day (90 days), with what was unusual; counts only. A signed-in owner only |
| `GET /v1/security/guard` | read | Sentinel Guard for this company ([docs/security/sentinel-guard.md](security/sentinel-guard.md)): its incidents, the actions it took (each with the detector finding behind it and whether it still stands), the proposals waiting for an owner (an emergency stop is only ever proposed), its daily canary and drift alarm, and whether its log chains. A signed-in owner or the CFO, never a key; read only. |
| `POST /v1/security/guard/{id}/undo` | read | Undo one of the guard's actions (a hold, a pause, a frozen payee, a step-up) or dismiss one of its proposals. A signed-in owner after a fresh passkey assertion (the sign-in alone does not count); never a key, never the guard. The CFO may, the same way, only what a possible takeover stopped while the owner who should look lost their access ([who may let go](security/sentinel-guard.md)). 409 when it is not this person's to let go. In the guard's log and the security events; every owner is told. |
| `GET /v1/keys` | admin | The company's API keys (never their secrets); paginated (limit, cursor). |
| `POST /v1/keys` | admin | A new API key; returned once. Since 5 Dec (controls A4f) only a signed-in owner makes one, with a fresh passkey check; an API key's call is only a proposal (`202`, `POST /v1/changes/{id}/confirm`). A key made by a key before then never has more scope or a later expiry than it, and is revoked with it. Since 26 Dec an owner may bind it to a program's own key pair with `dpop_jkt`, the RFC 7638 thumbprint of a P-256 public key: each request then sends `Authorization: DPoP <key>` and a `DPoP` proof (RFC 9449), and the key alone opens nothing (`cloud/src/dpop.ts`). At most 30 keys a day and 100 that work, 20 people added and 20 invited a day, 250 people in all (`cloud/src/companyQuota.ts`): past that 429 `company_quota` with the day it opens again, also when an owner confirms what a key proposed. |
| `DELETE /v1/keys/{id}` | admin | Revoke an API key, and every key it made down the chain (`also_revoked`). |
| `GET /v1/claude/connectors` | admin | The company's Claude connector tokens (never their secrets): name, whether it may propose payments, when made, expires, last used, revoked. With the MCP address. See [connect-claude.md](connect-claude.md). |
| `POST /v1/claude/connectors` | admin | Make a Claude connector token (a signed-in owner only): `{ name, propose?, submit?, expires_in_days? }`. It reads the books at `/mcp`. With `propose`, it can also file an invoice's payment for the CFO's approval, which only the CFO's passkey gives. With `submit` (a sandbox company only, never with `propose`), it is a submit-only token for the company's own AI: `submit_invoice` and `get_invoice` at `/mcp`, and `POST /v1/ai/invoices`. Returned once; only its hash is kept. It works at `/mcp` only. |
| `DELETE /v1/claude/connectors/{id}` | admin | Revoke a Claude connector token (a signed-in owner only): Claude's connection with it, and every access token signed for it, ends at once. |
| `POST /v1/ai/invoices` | read | A sandbox company's own AI, as an OpenAPI action (ChatGPT's GPT actions, or any agent that calls HTTP): `submit_invoice` over HTTP, the same function. A submit-only connector token and nothing else (403 for any other caller). The body is the manual form's; untrusted data, parsed strictly, test IBANs only, rate-limited (20 a minute a token), counted against the quota, filed through the same inbox. Answers `{ invoice, filed, approved: false, paid: false }`. |
| `GET /v1/ai/openapi.json` | anyone | The OpenAPI 3.1 document of `POST /v1/ai/invoices` alone, to import as an action (ChatGPT: Configure, Actions, Import from URL; authentication API key, Bearer). Nothing of any company in it. |
| `GET /connect-ai` | anyone | How to connect each AI client (Claude, ChatGPT, Cursor, VS Code, Gemini CLI, Windsurf) to `/mcp`: a tab per client, exact configs, one-click install links. |
| `POST /mcp` | read | Purser as a remote MCP server for any MCP client (Streamable HTTP; JSON answers, no session; MCP 2026-07-28 per request with `server/discover`, and 2025-11-25 to 2024-11-05 after `initialize`): tools, prompts and resources ([connect-claude.md](connect-claude.md)). It reads the books. With a token made to propose, it can also file an invoice's payment for the CFO. It never approves or pays. It takes a connector token, an access token from `/oauth/token`, or the demo company's public token (`purser-demo-read-only`). A 401 names the protected resource metadata. |
| `POST /mcp/airwallex` | read | The Airwallex sandbox (test money), read only, as a Code Mode MCP server ([codemode.md](codemode.md)): two tools, `search` over a small OpenAPI document of the allowed reads and `execute` running a declarative plan of allow-listed `GET` calls through kit11's gateway. It never writes, pays or converts. It takes a connector token or an access token from `/oauth/token`, not the demo company's public token; 20 requests a minute per token. |
| `GET /favicon.ico` | anyone | Purser's icon (ICO, 32 and 48 px), the site header's mark (`npm run cloud:icons`). |
| `GET /favicon.svg` | anyone | Purser's icon (SVG). |
| `GET /apple-touch-icon.png` | anyone | Purser's icon for a home screen (PNG, 180 px). |
| `GET /icon.png` | anyone | Purser's icon (PNG, 512 px): the MCP server's `serverInfo.icons` and the OAuth metadata's `logo_uri`. |
| `GET /.well-known/oauth-protected-resource` | anyone | OAuth protected resource metadata (RFC 9728) for `/mcp`: this cloud is its authorization server. |
| `GET /.well-known/oauth-protected-resource/mcp` | anyone | The same, at the path RFC 9728 derives from `/mcp`. |
| `GET /.well-known/oauth-authorization-server` | anyone | OAuth authorization server metadata (RFC 8414): registration, the consent page, the token endpoint; PKCE S256; public clients. |
| `POST /oauth/register` | anyone | Dynamic client registration (RFC 7591), public clients: `{ redirect_uris, client_name? }` (https, or http on localhost). The client's id is signed; nothing is stored. |
| `GET /oauth/authorize` | anyone | The consent page: paste a connector token made in Purser Cloud, or open the demo company (read only). PKCE S256 required. No script; its form may go only to this page and the client's own address. |
| `POST /oauth/authorize` | anyone | The consent page's answer. First comes the form's own token: signed, bound to this request (client, redirect address, PKCE challenge, state, resource), ten minutes, good once. That is what holds this route rather than the Origin check, since the page is reached through the client's redirects, often with `Origin: null` in an app's own browser. Then it takes a live connector token (no other key) or the demo, and sends the browser back to the client with a one-time code (one minute, kept as its hash). |
| `GET /openapi.json` | anyone | This API as OpenAPI 3.1, the same document as `/v1/openapi.json` (committed as [`openapi/purser.yaml`](../openapi/purser.yaml); [integrations](integrations/README.md)). |
| `GET /api` | anyone | The API reference: the OpenAPI document rendered as one HTML page, no script (styles by nonce only). |
| `GET /.well-known/agent.json` | anyone | The A2A Agent Card: Purser's skills (read and propose; none approves), the bearer auth scheme and where to call it (MCP, REST). |
| `GET /.well-known/agent-card.json` | anyone | The same A2A Agent Card at its newer well-known name. |
| `POST /oauth/token` | anyone | `authorization_code` with the PKCE verifier, for an access token; held to the sign-in limit per address. The code is spent on the first try, right or wrong. The token names the connector token it was issued for, never its secret, and lasts 30 days at most (never past the connector token). Revoking the connector token ends it. |
| `GET /v1/users` | admin | The company's people and their roles, each with `last_sign_in_at`, `passkeys` (a count), `linked_accounts` (the providers) and `deactivated_at` (null: active); paginated (limit, cursor). |
| `POST /v1/users/{id}/deactivate` | admin | Deactivate a person (a signed-in owner, fresh passkey assertion). First the engine revokes their approval keys (what they signed that has not run goes back; 502 and nothing changed when it cannot be reached); then their sessions end, every API key behind them is revoked, open invites are cancelled, their own e-mail address leaves the alert targets (`alert_targets_removed`; `alert_targets_left` lists who else hears, masked), and they cannot sign in or enrol. A deactivated CFO still counts as the company's CFO: no owner gains `approve`. Never the last owner who can sign in, the caller included (409, refused before the engine is asked). |
| `POST /v1/users/{id}/reactivate` | admin | Reactivate a deactivated person (a signed-in owner, fresh passkey assertion): they sign in with their passkeys again; keys revoked at the deactivation stay revoked. |
| `POST /v1/users/{id}/role` | admin | Change a person's role, `{ role }` (a signed-in owner, fresh passkey assertion): first the engine revokes their approval keys, on every role change, into the CFO role too (they enrol a new key, endorsed and cooling off; what they signed that has not run goes back; 502 and nothing changed when the engine cannot be reached); then their sessions end and the API keys behind them are revoked. Never the last owner's owner role, and never the company's last CFO's CFO role (409 `last_cfo`: erase them, or add another CFO who signs in first; checked again at commit). |
| `GET /v1/access-review.csv` | admin | The access review (a signed-in owner, fresh passkey assertion), one line per person, live API key, outside agent, link that works without a sign-in and place the company's data goes to (what it set, and the services of Purser's register that get company data), and a last line with the last sign-off; addresses masked, never a secret; a name that reads as a spreadsheet formula is written as text. |
| `GET /v1/access-review` | admin | The access review: people (role, status, passkeys, last sign-in), live API keys (last use), outside agents (AI connector tokens, agent passports), links and invites (auditor's links, linked chats, ask-mail senders, the CFO's signed delegations), where someone there sends the company's data (`outlets`: webhook, Slack, Teams, alert addresses, phones, the evidence bucket, connected accounts; masked), the services of Purser's register that get company data (`receivers`; for Claude also `company`: `off` when the company turned it off, `can_turn_off` when it can), the fingerprint of who has access and how, the last sign-off and when the next is due (90 days on) |
| `POST /v1/access-review/challenge` | admin | Start an owner's sign-off (a signed-in owner): `{ fingerprint }` as shown; a one-time challenge and its statement (the company, the owner, the fingerprint, the time, a nonce); 409 when the list changed |
| `POST /v1/access-review/sign-off` | admin | The owner's passkey signature over that statement (`{ challenge_id, credential_id, assertion }`, tag `purser/access-review/v1`), verified and kept with the statement in the company's audit trail (`access_review.signed`); once per challenge, for its company and owner; 409 when the list changed. Never a payment approval or a step-up |
| `GET /v1/agents/models` | read | Which model each agent ran and when that changed, from the company's own audit rows (agent.run, claude.read), and a coming model before it starts, or for 30 days after one that began in an emergency (`src/lib/announced.ts`) |
| `GET /v1/incidents` | read | The company's own record of data breaches (24 Dec 2026, `cloud/src/incidents.ts`), a signed-in owner or CFO only (403 for a key and every other role; an export made with a key holds the lines without their words): each with its lines, whether the 72 hours of Art. 33(1) GDPR still run, and the text for the authority ready to copy, in English and Dutch. `?running=1`: only the clocks that run. Purser sends nothing to the authority. |
| `POST /v1/incidents` | read | Write a breach down, the same people, session only: `{ aware_at, what, effects?, done?, data?, people?, people_about?, records_about? }`. `aware_at` is never in the future; the clock runs from it. The words are sealed at rest. Every owner is told that one was opened, not what it says. |
| `POST /v1/incidents/{id}/lines` | read | One more line, the same people: `added` (more is known, or a correction; another `aware_at` moves the hours, and every owner is told the old and the new end; when that makes a report late, `late_reason` is asked), `reported` (when, and the reference; after 72 hours also why it is late) or `not_reported` (the reason). No line is ever changed or removed: the database refuses it too. |
| `GET /v1/records/data` | read | Your data: who gets it (the services of the third-party register, sorted for this company: always, on and its own to switch off (Claude in a pilot: `switch_at`), off; `place`: where it keeps the data as far as the register records it, never a plain "EU"; `cloud/src/whoGets.ts`), which changes are announced before they start (and for 30 days after, one that began in an emergency), how long each kind stays (the purge's constants), what an erasure never touches; for an owner, whether a legal hold is set |
| `GET /v1/records/digests` | admin | The monthly digests kept (month, when made, SHA-256), whether their e-mail is on, and this month so far (read now, not kept) |
| `GET /v1/records/digests/{month}` | admin | One kept monthly digest (YYYY-MM): paid and who signed, payments of an earlier month that arrived after its report (`late`), what stood on hold and why, limit and supplier changes, exports of data; with its SHA-256 |
| `POST /v1/records/proof` | admin | Start one file with all proof of a period (24 Dec 2026, `cloud/src/proofPeriod.ts`): `{ "period": "2026-11" \| "2026-Q4" \| "2026", "lang"? }`, a signed-in owner with a fresh passkey assertion, never a key. Answers `{ id, period, done, of }`. `409 chain_broken`, with the row, when the audit log does not verify: then no file is made. An owner's earlier one ends. Each payment says how it was approved: signed with a passkey on the payment itself, signed through a batch, by code within the limit a person signed, or not approved. The batch or the limit it stands on is in the file too (`signed/`), with its signature, whatever day it is from. It is no audit opinion. |
| `POST /v1/records/proof/{id}/next` | admin | Make its next part (2,000 rows of the log, or 20 payments), for the owner who started it; everyone else gets 404. `{ status: "building", done, of }` until `{ status: "ready", url, files, bytes, signed }`: the zip's link, good once, for 15 minutes. Without the cloud's signing secret the file carries hashes and no signature, and its first page says so. The build may take a day, as long as a part comes at least every 15 minutes. That the file was made is written in the security events in the same write that makes it ready: when that fails, `503 not_told` and no link (ask again). At most 1,000 payments and 100,000 log rows (`413 too_large`). Kept a day; every owner is told. |
| `POST /v1/records/digest-mail` | admin | Switch the monthly digest's e-mail on or off (a signed-in owner, fresh passkey assertion): `{ on }`; every owner is told; the portal copy stays. Known limit: a month's e-mail that fails to send is not sent again; the report is still kept in the portal, and the next month's e-mail does not mention it |
| `GET /v1/users/{id}/role-rights` | admin | What this person would be able to do in each role, with everyone else as they are now (24 Dec 2026, `cloud/src/whoMay.ts`): `{ "roles": { "owner": [...], ... }, "approves_from"? }`, each a list of sentence names made from the rights the API checks (`approves_from`: until when nobody approves after the last CFO was erased). A signed-in owner. Changes nothing. |
| `GET /v1/users/{id}/passkeys` | admin | A person's passkeys (their ids and when each was enrolled). |
| `DELETE /v1/users/{id}/passkeys/{credential}` | admin | Remove a passkey (a signed-in owner only): it signs in no more, and the person's sessions and open invites (the ones they started too) end: invite them again after it, not before. Their auditor's links end, and what they signed for an agent's ask goes back to the CFO. Never the last owner passkey, and never the last passkey of the company's last CFO (409 `last_cfo`: erase them, or add another CFO who signs in first; checked again at commit). Since 24 Dec 2026 the API keys behind that person end too, with every key made from them (also one another person confirmed), except those the owner names in the same call (`?keep_keys=id,id`; 409 `keep_keys_unknown` or `keep_keys_parent`); the answer lists `keys_ended` and `keys_kept`, and every owner is told by name what stopped and what goes on. |
| `DELETE /v1/users/{id}/identities/{provider}` | admin | Remove a person's linked Google, Microsoft, GitHub or Apple account (a signed-in owner, fresh passkey check): it signs in no more, all of the person's sessions end, and their open invites stop, the passkey an accepted invite still had to make included (invite them again if they need one). The person and every owner are told. |
| `POST /v1/users/{id}/enrolment` | admin | Start a person's passkey enrolment: a single-use secret for 30 minutes (an owner's passkey: a signed-in owner only, once any owner has one). A person without a passkey starts over: the accounts linked with an earlier invite stop signing in and their sessions end (`accounts_unlinked`). |
| `POST /v1/users` | admin | Add a person (owner, cfo, accountant, viewer, clerk); they then enrol a passkey with an enrolment an owner starts. |
| `POST /v1/users/{id}/profile` | admin | Correct a person's display name or e-mail address (GDPR Art. 16, 21 Dec 2026): `{ display_name?, email? }` (`email: null` clears it); answers which fields changed. A signed-in owner with a fresh passkey assertion (`x-purser-step-up`; a sign-in just now is not enough), never a key: the e-mail address is where security notices go. Every owner is told (`person.contact_corrected`), and so is the old address. Never an erased person, never under a legal hold. A supplier's bank details only by the payee-change procedure. |
| `GET /v1/users/{id}/data` | admin | One person's data for an owner who answers their question (GDPR Arts. 15 and 20, 24 Dec 2026, `cloud/src/personData.ts`): the same file as `GET /v1/me/data`, also of someone who left or was erased. A signed-in owner with a fresh passkey assertion, never a key; every owner is told (`person.data_copied`); a colleague's whole name, address or id is taken out of every text in it, and `own_words` says what may still stand there (a first or last name alone, another spelling, a person outside the company), so an owner reads it before passing it on; 404 for another company's person |
| `POST /v1/users/{id}/erase` | admin | Erase a person's personal data (the books stay while the company uses Purser, then 30 days after it leaves, or seven years only if it asks for an archive). The person is told once, at the e-mail address they had. The CFO is not erased at once unless another CFO signs already: `202 { waits, waits_until, cfo_told }`, and 72 hours in which nothing changes and the CFO, told at every address on record, can stop it; then it happens by itself. 409 while one waits, and for 72 hours after an owner changed or removed the CFO's e-mail address (`cfo_address_changed`); 503 `cfo_not_told`, and nothing waits, when no mail went to a CFO who has an address (26 Dec 2026, `cloud/src/cfoGone.ts`). |
| `POST /v1/auth/cfo-stop/challenge` | anyone | Start the CFO's own no (the page `/cfo-stop`): a one-time challenge for five minutes. The passkey signs it under `purser/cfo-stop/v1`, so it is no sign-in and no approval. |
| `POST /v1/auth/cfo-stop` | anyone | The CFO stops what takes their place, with their own passkey and no sign-in: `{ challenge_id, credential_id, assertion }`. Ends their own removal that waits, and an approval key somebody else got since, while it cools off (never one a CFO's own key confirmed). Also a CFO an owner deactivated (new keys: for 30 days after it), and a passkey an owner removed. Opens no session. Every owner and the CFO are told. Answers `{ removal, keys }`; every refusal is the same 401. |
| `GET /v1/export/csv/{format}/{kind}` | read | Supplier invoices (`bills`: `xero`, `quickbooks`, `exact`, `lines`; one row per booked line, a bill that needs a code left out and counted in `x-purser-left-out`) or ledger journals (`journals`: `xero`, `exact`) as CSV (`lines` writes every booked line plainly) in that product's import columns; `from` and `to` narrow it. A format export, not a live integration ([connections.md](connections.md)). |
| `GET /v1/export` | admin | Everything the cloud holds for the company; documents listed, each fetched from /v1/documents/{sha256}. Needs admin and read; with a key, the record of data breaches comes without its words; a signed-in person after a fresh passkey assertion, always (24 Dec 2026). Every owner is told (security event `company.exported`, webhook `security.company_exported`): who, with a session or an API key, and how many documents. |
| `POST /v1/export/staged` | admin | After a fresh passkey assertion for a signed-in person, and told to every owner, as `GET /v1/export`. Build the company's export into the store in parts (one at a time, kept a day); returns a 15-minute, single-use signed link to its manifest, which needs no key: `manifest_link` (a bare URL and the `x-purser-export-link` header to send, for a program) or `manifest_url` (the same signature in the query, for a browser). Needs admin and read. |
| `GET /v1/export/staged/{id}` | admin | A staged export's state, with a fresh 15-minute link to its manifest while it is ready. Needs admin and read, and the same fresh assertion of a signed-in person; a key gets no link to an export a person made (403). |
| `GET /v1/export/download/{id}/{part}` | anyone | With its signed link only: one part (or the manifest) of a staged export, by its signed link (no key): the signature in the `x-purser-export-link` header, or in the query; each link is good once, for 15 minutes. The manifest carries a signed link per part. |
| `POST /v1/close` | admin | Close the company's account: access ends; records are kept until the retention day, then purged. The approval keys in its engine go right after (`approval_keys`: `removed`, or `pending` while they wait for the engine or a legal hold), and the engine pays nothing more. Every owner is told (`company.closed`), also when an admin key closed it. |
| `POST /v1/offboarding` | admin | A signed-in owner only, passkey checked in the last five minutes (never a key): offboard the company after downloading its staged export (`{ confirm: <the company's address>, export_id }`). The account closes; names become pseudonyms; e-mails, passkeys, sessions, keys and message targets go; then the approval keys in its engine (`approval_keys`: `removed`, or `pending` and tried again every five minutes); the bookkeeping is kept until the retention day, then purged ([privacy/retention.md](privacy/retention.md)). |
| `GET /v1/engine` | read | Where the company's engine stands: `mode` (`test_money`), the approval passkey, every active approval key with whose it is and its `cooling_until` (`passkeys`), the caller's own (`my_passkey`, the one past its cooling-off first, and since 2 December every one of theirs, `my_passkeys`), the continuity check (`continuity`: can approvals survive the loss of one passkey and of one person; it warns with advice, never blocks; [security/approver-continuity.md](security/approver-continuity.md)), how long a new key cools off here (`cooling_off`), the stand-in bank's balances, whether both chains verify, who reads (`reader`: `claude` under the caps or `parser`), who decides (`agents`: `code` until the agents join), and what this company's Claude calls cost so far against its cap (`spent_micros`, `cap_micros`, micro-USD at list price). |
| `POST /v1/engine/documents` | ap | Upload a supplier invoice: `{ filename, mime?, base64 }`, at most 15 MB once decoded (22,000,000 bytes of body). Filed, read and checked; answers `{ kind, sha256, invoice }`, or 400 with the inbox's reason when it refuses the file (not a PDF, too large), or 422 when the malware scan refuses it, in a plain sentence with what to do: a PDF with another file inside it (Factur-X and ZUGFeRD e-invoices are such PDFs), a locked one, one with a script (503 while the virus check does not answer). Nothing is filed then. An owner, an admin key or the AP clerk. 403 `agreement_missing` while the company's signed pilot agreement is not recorded, as on every way in for a company's own invoices ([agreement-gate.md](pilot/agreement-gate.md)). |
| `GET /v1/engine/exceptions` | read | The exceptions queue: every invoice the engine holds (blocked, needs review, needs a new supplier), due date first, with its reason codes (the checks' finding codes), `bank_details` when one concerns the account, the work on it (notes, call-backs asked for and recorded: who and when) and the last call-back recorded on a number on file (`callback`); `{ items }`. |
| `GET /v1/engine/reconciliation` | read | The differences between the books and the bank that nobody closed yet: `{ items }`, each with what the books say, what the bank says, how grave it is (`high` when money may be wrong at the bank, else `medium`), the day it should be dealt with (one day, or three) and who took it. They come from the engine's hourly comparison of the open and the recently paid payouts. The Payments page shows them only when there are any. |
| `POST /v1/engine/reconciliation/{id}/take` | read | A session only: an owner, the CFO or the AP clerk with their own passkey. One person takes a difference; another closes it with `{ note }`: what it was and what was done. The same person cannot do both (409), whatever name they use. It changes no money and no booking. A day that passes raises one alarm for the company. A bank that did not answer is no difference: once it answers and says the same, that one closes by itself. The same difference after its sign-off stays closed while it stands as it was, and is a new one when it changed or came back. |
| `POST /v1/engine/reconciliation/{id}/sign-off` | read | The other half: `{ note }`, by another person than the one who took it. Where exactly one person can sign (no other owner, CFO or AP clerk with a passkey, now or in the last 24 hours), that person closes what they took on their own: 24 hours after they took it or it last changed, with their passkey over exactly this difference and this note (`challenge_id`, `credential_id`, `assertion` from `POST /v1/engine/hold-actions/challenge`, action `close_difference`, `other` its `difference_sha256`). The record then says that one person closed it. With a second signer it takes two people again, also for one that was already open. |
| `GET /v1/engine/slo` | read | The company's own service levels for its money (X-PLAN-103; [docs/ops/slo.md](ops/slo.md), SLIs 4 to 6), from its engine's ledger over `?days=` (1 to 366, default 30): approval correctness (executed, correct, misses by proposal id), reconciliation (runs, clean, with differences, the longest gap) and pay once (bills paid, any paid twice), and whether each objective was met; one miss is a breach, and no reconciliation in the window is not measured, never met. Reads only; this company's own. 400 for another window. |
| `POST /v1/engine/invoices/{id}/notes` | ap | A session only. `{ text }` (1 to 500 characters): a note on a held invoice; `{ work }`. 409 when the invoice is not held. |
| `POST /v1/engine/invoices/{id}/callback-request` | ap | A session only. `{ note? }`: ask for the supplier to be called back on a number already on file; `{ work }`. |
| `POST /v1/engine/invoices/{id}/callback-confirmed` | ap | A session only. `{ on_file: true }` and nothing else: the bank details were confirmed on a call-back to a number already on file. Who and when are recorded; the number is never sent nor stored, only its contact's id. 409 `no_number_on_file` when the supplier has no phone number that was on file before the invoice came; a record from before 24 December 2026 reads `number_used: "not checked"`. `{ work, approves: false }`: it approves nothing, releases nothing and changes no payee. |
| `POST /v1/engine/invoices/{id}/correction` | ap | A session only. Any of `{ vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban, bic, reference, credit_note: true, credits_invoice_no }`: a person corrects what was read, or types what could not be read. What was read is kept beside it with who and when, every check runs again and the invoice is held until an owner carries on over exactly those fields with their passkey (`/hold-cleared`), after which its payment always takes the CFO's own signature; another account counts as a changed account. `{ invoice }`. 409 once it waits for a signature, was sent for payment, paid or rejected, while a new supplier from it is before the CFO or approved, or when a value is not one. |
| `POST /v1/engine/invoices/{id}/read-again` | ap | A session only, `{}`: read a document again that Purser could not read, where a model may read it. `{ read, invoice }`; with `read: false` nothing changed. 409 when it was read or typed already, or when no model is available. |
| `GET /v1/engine/stopped-files` | ap | The files the malware scan refused, uploaded or in an e-mail, newest first: `{ items: [{ id, filename, from, reason, bytes, received_at, status, deleted_on, may_let_in, decided_by, decided_at, note, invoice_id }] }`. Their bytes stay in the company's engine, encrypted as its documents are, for 30 days, and are never answered. |
| `POST /v1/engine/stopped-files/{id}/let-in` | admin | A signed-in owner with a fresh passkey assertion (never a key, an agent or a model). `{ note }` (10 to 300 characters): let one in that only could not be checked in full (`may_let_in`): another file inside it, a lock, a part that does not open. It is read and checked as any upload, and its invoice is always held (`released_file`), on every later check, until an owner's passkey ends that hold. A virus, a file that does things by itself or one that is two files at once: 409, always. |
| `POST /v1/engine/stopped-files/{id}/delete` | ap | A session only, `{}`: delete a refused file now. `{ deleted: true }`; 409 when it was decided already. |
| `POST /v1/engine/supplier-contacts` | admin | A signed-in owner with a fresh passkey assertion (never a key, an agent or a model). `{ vendor, kind (phone or email), value, source (master_data, contract, onboarding_call or prior_correspondence), source_ref? }`: a contact in the supplier master data, from the company's own records, never from the invoice or the e-mail that asks for a change. A call-back is made only on a contact added before the change it verifies, and only a phone number confirms. `201 { contact }`; every owner is told (without the number). |
| `GET /v1/engine/supplier-contacts/{id}/export` | read | A supplier's contact person's own data (an owner, CFO or AP clerk, signed in): their rows on file, where each came from, the call-backs naming them, the invoices that carry the number (`found_in`) and what an erasure leaves (`stays`) |
| `POST /v1/engine/person-search` | read | The invoices that name a person (GDPR Art. 15, 24 Dec 2026, `src/ap/personSearch.ts`): a signed-in owner with their passkey, never a key. `{ q, after? }`: a name, an e-mail address or an IBAN, in the body so it is in no address or log. Answers a part at a time (`looked` of `total`; send `after: next` until `next` is null): the invoices found (`found_in`), those that could not be read whole (`not_opened`, among them each with another file inside it, a PDF too: nothing is known of them), with nothing found what that is worth (`not_found`: "Not found in the text Purser can read", and to look yourself before you answer), where it looked and where not (`searched`: the text of each invoice, its file name, the sender and subject of its e-mail; not the rest of that e-mail, nor words inside a picture), and why they stay (`?lang=nl`). The security event says that a search was made and how much it found, never what was asked |
| `POST /v1/engine/supplier-contacts/{id}/erase` | admin | Erase a supplier's contact person (a signed-in owner, fresh passkey assertion): their rows, in place; 409 while a signed call-back names them (kept with the books) or under a legal hold; 503 when the hold cannot be read |
| `POST /v1/engine/hold-actions/challenge` | admin | A signed-in owner (never a key). `{ action (reject, release_copy, ask_bank, own_account, clear_check, clear_hold, release_debit or set_aside), target (the invoice, AP-…, the payee's id, `own-account`, or the payment, P-…), other? (release_copy: the other invoice; clear_check: `paid` or `not_paid`; release_debit: the notice shown, `N-…`; set_aside: the correction shown, `cor_…:AP-…` or `cor_…:none`), text (the reason, the note, the IBAN, or the account's name, IBAN and BIC on a line each) }`: the one-time passkey confirmation of one action that ends a possible invoice clone's hold (round 7, [fraud-defense.md](security/fraud-defense.md#6-the-same-invoice-under-another-supplier)). `200 { challenge_id, statement_sha256, nonce, says: { en, nl }, frees?, corrects? }` (`says`: what the action does, in plain words, made from what is bound; `frees`: for a rejection, the invoices it sets free, `corrects`: the invoice this one is its supplier's correction of; both bound to it, as the sorted list `frees` then `corrects:AP-…`; a rejection takes no `other`), five minutes, used once; the passkey signs SHA-256("purser/hold-action/v1" ‖ 0x01 ‖ statement_sha256 ‖ nonce). |
| `POST /v1/engine/invoices/{id}/rejection` | admin | A signed-in owner, with the passkey over this rejection's confirmation (never a key). `{ reason, challenge_id, credential_id, assertion }`. Ends the hold on another supplier's invoice held as a possible copy of this one; a payment the CFO signed before is closed and signed again. `200 { invoice }`; `409 { error }`; `403` for a confirmation made for another invoice, action, text or company, or used before; every owner is told. |
| `POST /v1/engine/invoices/{id}/release-copy` | admin | A signed-in owner, with the passkey over this release's confirmation. `{ other (AP-…), note, challenge_id, credential_id, assertion }`: two suppliers' invoices with the same number and total are both genuine, after checking both on contacts already on file. `200 { invoice }`; `409 { error }`; `403`; every owner is told. |
| `GET /v1/engine/purchase-orders` | read | The company's purchase orders (P13-011): `{ orders: [{ po_no, vendor, currency, ordered, received, invoiced, status, invoices, by, at }], total }`, open ones first, the newest 500. |
| `POST /v1/engine/purchase-orders` | ap | A signed-in person, never a key: `{ po_no, vendor, currency, amount }`. Records an order; pays, approves and files nothing. The supplier's bills that are not on their way to payment are checked again at once: one that asks more than arrived waits for a person (`amount_not_expected`). Answers `checked_again: [{ id, status }]`, never the list; 409 with the reason. The portal's page: `#/orders`. |
| `POST /v1/engine/purchase-orders/receipt` | ap | The same, for what arrived: `{ po_no, amount }`, never more than was ordered. |
| `POST /v1/engine/purchase-orders/close` | ap | The same, to close an order: `{ po_no }`. |
| `POST /v1/engine/purchase-orders/import` | ap | The same, for a list from the company's own system: `{ csv }` (at most 200 KB), whole or not at all. |
| `POST /v1/engine/invoices/{id}/do-not-pay` | ap | A signed-in person who may handle invoices, never a key; no passkey, since it can only stop money. `{ reason }` (3 to 300 characters): a held invoice (blocked, needs review, needs a supplier) is never paid. Final, audited (`ap.do_not_pay`), every owner is told. 409 `not_held`; 409 `frees_others` when it would set another supplier's invoice free (then `/rejection`, an owner's with their passkey). |
| `POST /v1/engine/invoices/{id}/paid-elsewhere` | ap | "I paid this at my own bank": a signed-in person who may handle invoices, never a key. `{ how, paid_on? }`: `card`, `direct_debit` or `own_bank`, and the day when known. Purser never pays the bill; it stays in the books as a settled cost (2100 against 1590) and a later copy is still held as a double. Audited (`ap.paid_elsewhere`). 409 once a payment of it is filed, signed, under way or made, and for a copy of another bill |
| `POST /v1/engine/invoices/{id}/paid-elsewhere/reopen` | ap | Open that bill again: the same people. `{ note }`, kept with the bill. It goes through every check again, a real bank account in a test company stays blocked, and the CFO signs its payment whatever the amount |
| `POST /v1/engine/invoices/{id}/hold-cleared` | admin | "I checked it, carry on": a signed-in owner, with the passkey over this invoice, its content and exactly the reasons shown (`clear_hold`). `{ note, challenge_id, credential_id, assertion }`. Ends the hold and nothing else; the payment takes its own signature and is never paid alone. 409 with the code of what ends the hold instead: `callback`, `compare`, `reject`, `supplier`, `debit`, `over_cap`, `stopped`; `changed` when the check it runs at once finds something new. |
| `POST /v1/engine/invoices/{id}/release-debit` | admin | Pay a bill yourself that its supplier says it collects by direct debit: a signed-in owner, with the passkey over this release's confirmation (`release_debit`); never a key. `{ other (the notice shown, the invoice's `debit_hold.notice`, `N-…`), note, challenge_id, credential_id, assertion }`, for a held bill, for one that waits for its signature, and for a copy that is blocked or not to be paid while its notice holds another payment of the bill (`debit_hold.of` on that other invoice names it). Ends that hold and no other; every signature given before for the bill is asked again, and the payment is never paid alone. `200 { invoice }`; every owner is told; `403` for another confirmation. 409 `not_held`, `changed` (another notice came since), `stopped`, `refused`. |
| `POST /v1/engine/invoices/{id}/correction-set-aside` | admin | Set a supplier's own correction of this invoice aside where no invoice of it is left to reject ([a2a.md](integrations/a2a.md)): a signed-in owner, with the passkey over exactly this correction (`set_aside`); never a key. `{ other (the correction shown, from the invoice's `correction`), note, challenge_id, credential_id, assertion }`. The invoice can then be paid as it was, with its own signature. `200 { invoice }`; every owner is told; `403` for another confirmation. 409 `decide_new` (its invoice can still be rejected: `/rejection` of that one), `not_open`, `not_read`, `changed`. |
| `GET /v1/engine/payees` | read | The payees on file and what each payee's bank last said about the account (Verification of Payee): `{ on (payee.vop), items: [{ beneficiary_id, name, iban_last4, bank (check_id, result, matched_name, checked_at) or null, no_match, not_asked }] }`. The last four digits only, never the account or its hash. `not_asked`: a question since that did not reach the bank, which counts for nothing. |
| `POST /v1/engine/payees/{id}/ask-bank` | admin | A signed-in owner, with the passkey over this question's confirmation. `{ iban (the payee's account on file), challenge_id, credential_id, assertion }`: after a Verification of Payee no match, the payee's bank is asked again through the engine's Airwallex wiring. `200 { check_id, result, matched_name }`; `409 { error }` (no provider, the bank not asked through Airwallex here, another account); `403`; every owner is told. |
| `GET /v1/engine/callbacks` | read | A signed-in owner, CFO or AP clerk only (a viewer and a key are refused). The call-back of new or changed payee accounts (X-PLAN-062, [security/fraud-defense.md](security/fraud-defense.md)): `{ on, outcomes, tasks, waiting, done, contacts }`: the open tasks with the contact to call from before the change and the account's masked IBAN, the accounts waiting for one (the phone number to call, or how to find one; `by_email` when an e-mail confirmed it before, which no longer counts), the latest recorded, the contacts on file. |
| `POST /v1/engine/callbacks/accounts/{id}/phone` | admin | A signed-in owner with a fresh passkey assertion. `{ value, where, printed? }`: a phone number they found themselves, for an account (C-…) whose supplier has none from before the change that can be reached, with where they found it. It confirms nothing; the call may then be made on it, and the latest one counts. `201 { contact }`; every owner is told. 409 while a number from before the change is there to call and no signed call-back for this account says it cannot be reached, when `where` names the invoice or its e-mail, and after a denial. 409 `printed_on_bill` with `printed_on` for a number the bill or its mail prints: sent again with `printed: true` it is taken, and that stays visible (`contact.printed_on`). For a supplier already on file, `contact.other_person` then says that someone else than this owner records the "yes". |
| `POST /v1/engine/callbacks/open` | read | A signed-in owner, CFO or AP clerk. `{ account (C-…), contact_id? }`: opens a task on a contact from before the change (a contact added after it, taken from or printed in the change's own document is refused, 409 with the reason). `201 { task }`; it changes nothing else. |
| `GET /v1/engine/callbacks/{id}/statement` | read | A signed-in owner, CFO or AP clerk. `?outcome=` one of the fixed codes: `{ task, outcome, recorded_at, statement, outcome_sha256, challenge, rp_id, allow }`; the passkey signs `challenge` = SHA-256("purser/callback/v1" \|\| outcome_sha256), good for 15 minutes; `allow` lists the person's own approval keys. 403 for `CONFIRMED_ON_KNOWN_CONTACT` on an e-mail address, or by the person who put a number on file that the new bill prints too while someone else could call, and without a key past its cooling-off. |
| `POST /v1/engine/callbacks/{id}/outcome` | read | A signed-in person (owner, CFO or AP clerk) with their own approval passkey; never a key, an agent or a model. `{ outcome, recorded_at, credential }`, no free text: the engine verifies the assertion over the statement it recomputes, refuses a key of someone else, one in its cooling-off and an assertion used before (403 `refused`, audited, every owner told). `{ task, lifted, approves: false }`: CONFIRMED_ON_KNOWN_CONTACT lets the account's payments run under every other rule; a denial holds the account whatever the policy says. |
| `GET /v1/engine/bill-calls` | read | A signed-in owner, CFO or AP clerk only. The bills held because of their bank account, each with the numbers on file that may be called about it, what was noted for that very account, and who first said it is not theirs: `{ outcomes, bills }`. |
| `GET /v1/engine/bill-calls/{id}` | read | A signed-in owner, CFO or AP clerk. One bill as the list shows it, for its own page (the list stops at 100): `{ bill }`, `null` when it is not held for its account. |
| `GET /v1/engine/bill-calls/{id}/withdrawal` | read | A signed-in owner, and another one than who noted it. `?note=` (BC-…): what to sign to withdraw a "this is not our account" noted by mistake; the passkey signs SHA-256("purser/bill-call-withdraw/v1" \|\| statement_sha256). |
| `POST /v1/engine/bill-calls/{id}/withdraw` | read | The same owner, with their own approval passkey: `{ note_id, recorded_at, credential }`. The note is kept and shown with the withdrawal. No hold ends and nothing becomes payable. `200 { denied, approves: false }`; every owner is told. |
| `GET /v1/engine/bill-calls/{id}/statement` | read | A signed-in owner, CFO or AP clerk. `?contact=` (K-…) and `?outcome=` (`THEIRS`, `NOT_THEIRS`, `NO_ANSWER`): `{ outcome, recorded_at, statement, statement_sha256, challenge, rp_id, allow }`; the passkey signs `challenge` = SHA-256("purser/bill-call/v1" \|\| statement_sha256), good for 15 minutes. 403 for a bill not held for its account, or a number that may not be called about it. |
| `POST /v1/engine/bill-calls/{id}/note` | read | A signed-in person (owner, CFO or AP clerk) with their own approval passkey; never a key, an agent or a model. `{ contact_id, outcome, recorded_at, credential }`: a note of what the supplier said about one held bill. `201 { note_id, bill, approves: false }`: the bill stays held, nothing becomes payable, and no payment check reads it ([security/fraud-defense.md](security/fraud-defense.md)). |
| `GET /v1/engine/invoices` | read | The engine's invoices: status, whether it can be paid, what the checks found, its proposal, and `same_invoice` where another supplier's invoice has the same number and total (`held`, and both side by side: account ends only); `{ items }`. |
| `POST /v1/engine/invoices/{id}/pay` | propose | File the invoice's payment for approval: `{ proposal }`, or 409 with the engine's reason; 404 for an invoice the company's engine does not hold. Nothing is paid before the approval. With `{ "from": "own_bank" }` it is planned as a file for the company's own bank instead, always for a person's Face ID ([integrations/bank-file.md](integrations/bank-file.md)). A key with `read` and `propose` is what an agent or integration gets ([integrations](integrations/README.md)); `admin` covers it. |
| `GET /v1/engine/proposals/{id}` | read | One proposal: the hash of its exact terms, the challenge a passkey signs, the facts a person reads; `{ proposal }`. |
| `GET /v1/engine/proposals/{id}/bank-file` | approve | v1.7.0, a signed-in approver only, never a key (the file holds both full IBANs): the SEPA credit transfer file (pain.001.001.09) an approved bank file payment was executed as, `{ bank_file }`; 404 when none was filed; 409 when the passkey that signed it was stopped since, the signed account is no longer the supplier's on file or the file is no longer what was signed (24 Dec 2026), during the emergency stop, for a payee blocked since, after any late warning about the bill or the payee (the supplier collects it itself, the bill was rejected or copied, a denied call-back, a no match from the payee's bank, a canary, the sanctions list naming the payee or gone stale), once the payee's account on file was replaced or the key that signed was revoked (the answer says what to do), once any line of the bank's statement is on record for the payment, or while Purser cannot note that it was made. Only after an owner recorded that the bank did not pay is it handed out again, with a `warning`; a `warning` also comes with a file while the statement shows an unnamed payment of the same amount. The file is made once, by execution after the passkey; each download writes an audit row ([integrations/bank-file.md](integrations/bank-file.md)). |
| `GET /v1/engine/own-account` | read | The company's own bank account that a bank file is paid from: `{ account }` with its name, BIC and last four digits, and how many files wait for a statement. Never the full number. |
| `POST /v1/engine/proposals/{id}/own-bank-check` | admin | A signed-in owner, with the passkey over exactly what the bank said, the flagged bank statement lines and the reason. `{ answer, reason, challenge_id, credential_id, assertion }`, `answer` being `paid` or `not_paid`. After `paid` the file is never handed out again; after `not_paid` it may be, with a warning, unless another line still shows the payment. `paid` also puts an earlier, wrong `not_paid` right; never the reverse. `200 { own_bank }`; `409` when nothing asks for a check. The lines stay on record, and no second file or payment of the bill becomes possible, but for one case (24 Dec 2026): the file may never be handed out again, because the key that signed it was revoked or the supplier's account was replaced, and no statement line shows it. `not_paid` then records that the bank has nothing of it, and the bill is given back: it needs a new proposal and a new signature. Audited; every owner is told. |
| `POST /v1/engine/proposals/{id}/file-thrown-away` | admin | A signed-in owner says a payment file was never uploaded, with the passkey over exactly that file, how often it was downloaded and the reason. `{ xml_sha256, reason, challenge_id, credential_id, assertion }`. The file is never handed out again; the bill can be paid again under a new signature. `200 { thrown_away: true }`; `409` once the bank's statement shows the payment or one that may be it. Audited; every owner is told. |
| `POST /v1/engine/own-account` | admin | A signed-in owner, with the passkey over exactly these three values. `{ name, iban, bic, challenge_id, credential_id, assertion }`. A published test IBAN only. An audit row and a notice to every owner say who set it. |
| `POST /v1/engine/passkey/start` | approve | A session only, never a key. Start the signed-in person's approval passkey: `{ challenge, code, rp, user, exclude }`. `user.id` is a handle of this registration, so a device keeps the key it already has; only the person who started it finishes it. With `{ add: true }` (2 December): one more approval key beside the person's own (a security key kept in the company safe, a second device; at most three each), labelled on their name ("Carla (key 2)"), which replaces nothing; it still needs an active key's endorsement or a second owner, and cools off. 409 past three. |
| `POST /v1/engine/passkeys/{credential}/revoke` | read | Stop an approval key, after a fresh passkey assertion (`x-purser-step-up`), a person signed in with their passkey only. Another person's key only while it cools off (the veto: an owner, or an approver whose own key is past its cooling-off; never the key's own person), which also cancels that person's recovery still in progress; one's own key (a lost phone, or a new one still cooling off that its person did not make) only while keeping another key past its cooling-off; one's own security key (the second key of high-risk payments) at any time. What the key signed that has not run goes back for a new signature (`voided`). Told to every owner (`approval_key.vetoed` or `approval_key.removed`; `security_key.removed` for one's own security key). [security/approver-continuity.md](security/approver-continuity.md). |
| `POST /v1/engine/passkey/finish` | approve | A session only. `{ code, credential }`: the new passkey, labelled with the signed-in person's name; answers `{ credential_id, how, cooling_until }`. The company's first key needs nothing more. While another approval key is active, the first answer is 409 `endorsement_required` with `endorse: { credential_id, challenge, keys }`, and the same request again must carry `endorsement` (an active approval key's assertion over that challenge, checked by the engine) or `cosign: { credential_id, assertion }` (another active owner's sign-in passkey over it, checked by the cloud). While a CFO's approval key works, the person's own included, only a CFO's key confirms: `endorse` then says `needs: "cfo_key"` and lists those keys. The same while a CFO's new key waits that a CFO's own key confirmed (a new phone): the list is empty then, and nobody confirms a key until the wait ends. An owner who added or last invited the person does not confirm while another owner could. A recovered owner's first new key needs neither. A bad one is 403 `endorsement_refused`. The id of a key that is already active is answered only to its own person, never handed to another (409). Such a key approves nothing until `cooling_until` (72 hours; 0 on a /try test company, with `cooling_note`). Every new key and refusal is told to the owners, and a new key also to everyone else who holds one ([security/roles.md](security/roles.md)). 503 `cfo_not_told`, and the new key is stopped, when a CFO who could stop it has an e-mail address and no mail went. |
| `POST /v1/engine/passkey/pq/start` | approve | A session only. Starts binding a post-quantum leg (an ML-DSA credential, e.g. from the Purser PQ Authenticator) to the signed-in person's own approval passkey: `{ challenge, rp, user, partner, exclude, vouch_keys }`. Once a company has bound one, every approval needs both signatures (docs/security/pq-passkey.md). 409 when there is no passkey to bind to. |
| `POST /v1/engine/passkey/pq/finish` | approve | A session only. `{ credential, partner_binding, pq_binding, vouch? }`: the new ML-DSA credential (attestation "none") and the passkey's and the new key's signatures over the binding (and an active leg's vouch while one is active); answers `{ credential_id, partner_credential_id, label, replaced }`. From then on ES256 alone and ML-DSA alone are refused. 409 with the reason. |
| `POST /v1/engine/passkey/pq/{credential}/revoke` | approve | A session only. `{ assertion }`: the leg's own signature removes it; nothing else does. The company keeps requiring a leg. 409 with the reason. |
| `GET /v1/engine/notary/devices` | admin | An owner (signed in, or by an admin key); another role, a read key or a laptop's device-attest key gets 403. The remote attestation view (X-591-053): every Purser OS laptop whose attestation policy is pinned, with its policy id, its notary key ids, the engine's own last verdict on its TPM quote (`ok`, when, the max age, why it failed), `counts_now` (whether its N2 co-signature counts now) and `why_not`; `{ devices }`. Read only: a verdict is the engine's own check of the quote, never the laptop's word; a laptop reported lost never counts. |
| `POST /v1/engine/notary/devices` | admin | A signed-in owner, after a fresh passkey assertion (`x-purser-step-up`); never a key. Pins a Purser OS laptop's attestation policy and the notary key (N2) on it: `{ key_id, policy }`, the laptop's `purser.device-attestation-policy/v1` from its enrolment. Only tightens: that key's co-signatures then count only while the laptop's latest attestation, checked by the engine, passed within the policy's max age, never after it was reported lost. A device's policy is pinned once. Every owner is told. 403 for a caller who is not an owner, 409 with the reason ([docs/security/purser-os-hardening.md](security/purser-os-hardening.md), 7). |
| `GET /v1/engine/notary/devices/{device}/evidence` | admin | What the engine judged last for a laptop, whole (`purser.laptop-evidence/v1`: the nonce, the policy, the evidence, the verdict), for `scripts/verify-laptop-evidence.py`, a check that shares no code with Purser. 404 when none is kept. |
| `POST /v1/engine/notary/measurements/withdrawn` | admin | A signed-in owner after a fresh passkey assertion; never a key. `{ value, reason }`: a release, a firmware value or a boot application no laptop may run any more. A laptop whose last passing quote had it stops counting at once. Every owner is told. `{ value, stopped }`. |
| `POST /v1/engine/notary/devices/reenrolments` | admin | A signed-in owner, after a fresh passkey assertion (`x-purser-step-up`); never a key. Asks to re-enrol a laptop reported lost (P07-020): `{ key_id, policy, ek_public, ak_public }`, its new policy after its TPM was cleared (a new device name, a new AK, the same TPM: `ek_name`) and the TPM's EK and AK. Nothing is pinned yet. Every owner and the CFO are told. `{ reenrolment_id, device, lost_device, expires_at, credential, alone_from }`; 409 with the reason. |
| `GET /v1/engine/notary/devices/reenrolments` | read | An owner's or the CFO's own session: the re-enrolments that wait, who asked, whether the laptop answered, from when the one who asked may confirm alone, and why you may not confirm. |
| `POST /v1/engine/notary/devices/reenrolments/{id}/proof` | admin | A signed-in owner after a fresh passkey assertion: `{ answer }`, what `purser-attest activate` printed on the laptop for the credential. Right only from the lost laptop's own TPM. |
| `POST /v1/engine/notary/devices/reenrolments/{id}/confirm` | read | A second person: an owner or the CFO, signed in with their own passkey after a fresh assertion, who decides here for a day or more; or the owner who asked, alone, from `alone_from` (72 hours after every owner was told). The laptop has answered first. A key, a viewer, an accountant: 403. Every owner is told. `{ device, key_id, policy_id, lost_device }`; 409 with the reason. |
| `POST /v1/engine/notary/devices/reenrolments/{id}/cancel` | admin | A signed-in owner after a fresh passkey assertion: cancels a re-enrolment that waits. Every owner is told. `{ cancelled }`; 404 for a malformed id, 409 when it is not waiting. |
| `POST /v1/engine/notary/devices/{device}/nonce` | read | That laptop's own device-attest key only (`POST /v1/security/device-attest-keys`); an admin key, a session or another device's key gets 403. A one-time nonce for the laptop's next TPM quote: `{ nonce, expires_at }` (32 bytes, base64url, five minutes, at most eight open). 409 for a device with no policy pinned, or one a lost-laptop report named. |
| `POST /v1/engine/notary/devices/{device}/attest` | read | That laptop's own device-attest key only; an admin key, a session or another device's key gets 403. The laptop's TPM quote over that nonce, `{ nonce, evidence }` (purser-attest's evidence). The engine checks it against the pinned policy and records the verdict the payment guard reads; the nonce is used once, whatever the quote says. `{ ok: true, at, max_age_seconds }` or `{ ok: false, reason }`; 409 for a used, expired or unknown nonce, or a laptop reported lost (nothing recorded). |
| `POST /v1/engine/passkey/pq/recovery` | read | A signed-in owner or the CFO, after a fresh passkey assertion (`x-purser-step-up`); never a key. Asks to recover a lost post-quantum key: `{ partner, reason }`, the approval passkey whose post-quantum key was lost. Answers `{ recovery_id, challenge, confirm_by }`. Two different people (another account and another display name: the same account or the same name is one person) confirm it within a day, each with their own approval passkey over the challenge. Where nobody else holds an approval key, nor held one in the last 72 hours, the person's own signature is enough, for their own passkey, and only when every owner and CFO can be told by e-mail. Then 72 hours run, any owner and the CFO can stop it, and after them the passkey's next post-quantum key binds without a vouch, once. One runs at a time. The company's hybrid requirement never lifts. Every owner and CFO is told. 403 for another caller, 409 with the reason. |
| `POST /v1/engine/passkey/pq/recovery/{id}/confirm` | read | A signed-in owner or the CFO, after a fresh passkey assertion. `{ assertion }`: the caller's own active approval passkey over the recovery's challenge. The second different person (another account and another name; one person's two keys, or two accounts under one name, count once) starts the 72 hours; so does the first where nobody else could confirm (`alone: true`). Only confirmations whose key is still live count, then and when the new key is bound. Every owner and CFO is told; when one person started it and they could not all be mailed, nothing waits (503). Answers `{ recovery_id, confirmed_by, not_before, alone }`; 403 for another caller, 409 with the reason. |
| `POST /v1/engine/passkey/pq/recovery/{id}/cancel` | read | A signed-in owner or the CFO, after a fresh passkey assertion, with or without an approval key: stops a recovery that is not used yet. Every owner and CFO is told. Answers `{ cancelled }`; 403 for another caller, 409 when it is not waiting. `GET /v1/engine` says `pq_recovery` while one runs. |
| `GET /v1/engine/passkey/pq/wraps` | read | A session only. The hybrid post-quantum approval's default kind of leg (an ML-DSA-87 key in the console's own Web Worker, unlocked by the passkey's PRF): the signed-in person's such legs with their wrapped seeds, `{ company_id, legs: [{ credential_id, partner_credential_id, company_id, alg, version, wrapped_seed, iv }] }`. The seed is wrapped with AES-256-GCM under a key only that passkey's PRF output gives; the engine holds no seed ([docs/security/post-quantum.md](security/post-quantum.md)). |
| `GET /v1/engine/keylog` | read | Key transparency ([docs/security/key-transparency.md](security/key-transparency.md)): the company's approver-key log as the engine verified it: whether it is on, its state (`off`, `ok`, or the alarm: `fork`, `rollback`, `tampered`, `bad_head`), the blinded log id, the log's public keys, the signed tree head (Ed25519 + ML-DSA-65) and every approval key ever enrolled, replaced or revoked with what authorised it. |
| `GET /v1/engine/approval-log` | read | The approval log ([docs/security/approval-log.md](security/approval-log.md)): every decision on a payment (approved, refused, a first of two signatures, too late, or paid by code within the limit) with its opened leaf and its signature checked again, the signed head over all of them and the proofs asked for. It never stops or allows a payment. |
| `POST /v1/engine/security-key/start` | approve | A session only. Start registering a security key (USB or NFC, such as a YubiKey) for the signed-in person, beside their approval passkey: the second key of high-risk payments. Answers the challenge, user, relying party and credentials to exclude. |
| `POST /v1/engine/security-key/finish` | approve | A session only. `{ credential }`: refused when the browser reports a platform authenticator (Face ID, Touch ID) or the credential is already registered; answers `{ credential_id }`. |
| `POST /v1/engine/policy/second-key` | admin | `{ changes: [{ key, to }] }` of `approval.second_key_eur`, `approval.second_key_new_payee`, `approval.second_key_bank_changed`, `approval.second_key_new_country`: a policy change the CFO then approves with Face ID; nothing changes before that. |
| `GET /v1/engine/policy/security` | read | The company's Security settings area (X-PLAN-098, X-PLAN-099, `src/policy/securitySettings.ts`): existing CFO policy keys only, grouped as limits per agent (`ap.alone_eur`, `cap.*`), card (`card.*.per_tx`, `card.*.monthly`) and payee (`approval.anomaly_first_eur`, `approval.anomaly_new_payee_eur`, `payee.cooling_small_eur`), four eyes (`approval.four_eyes_eur`), cooling-off (`payee.cooling_hours`, `approval.cooldown_minutes`), the post-quantum leg (`approval.pq_required`), the call-back (`payee.callback_verify`), the second person (`approval.policy_sod_eur`), the name check at the payee's bank (`payee.vop`, `payee.vop_not_possible`), an unusual amount (`approval.anomaly_multiple`, `approval.two_people_multiple`) and, only for a company that has co-signers, the bank key that opens only with them (`bank_key.quorum`), each with its label, unit, bounds and the value in force (for `ap.alone_eur`, the limit the CFO signed); and `cosigners`: how many there are and how many sign above which amount, or null. The console's `#/security-settings`, which also shows the company's own security settings, its own copy of the proof, its last 30 days and its data (`cloud/src/securitySettingsView.ts`). |
| `POST /v1/engine/policy/security` | admin | A signed-in person after a fresh passkey check; never a key. `{ changes: [{ key, to }] }` of the area's keys, in one transaction, all or nothing. What tightens (`src/policy/loosens.ts`) is written at once and audited (`policy.changed`, `tightened_at_once`). What loosens needs a fresh passkey assertion (`x-purser-step-up`; 403 `step_up_required` without it, nothing changed) and goes as a policy change the CFO signs with the passkey; above `approval.policy_sod_eur` a second person signs too, and whoever asked never approves it. Any change of `ap.alone_eur` is such a policy change, since only a signed limit counts. Every owner is told (`security_settings.tightened`, `security_settings.change_proposed`). Answers `{ applied, proposed, proposal }`; 409 with the reason when refused. |
| `POST /v1/engine/policy/cooldown` | admin | A session only. `{ minutes }` of 0, 5, 10, 15 or 30: the CFO's cancel window (`approval.cooldown_minutes`, off by default), a policy change the CFO then approves with the passkey. With it set, an approved payment waits that long before it is paid (`cooldown_until` in the approval's answer; the company's engine pays it when the window ends), and `GET /v1/engine` says `cancel_window: { minutes, waiting }`. Every approval of a payment, window or not, sends what was signed to the company's alert targets (docs/security.md, accepted risks). |
| `POST /v1/engine/proposals/{id}/cancel` | approve | A session only, never a key. Cancels an approved payment before it is paid (a batch with its lines): `{ cancelled }`; closed for good, `proposal.cancelled` in the audit log, every owner told. A batch that still waits for its signature is cancelled here too, with its payments (`proposal.superseded`): its invoices are ready to pay again. 409 when it is neither, and for one payment of a batch. |
| `POST /v1/engine/proposals/{id}/lines/{line}/remove` | approve | A session only, never a key. Takes one payment out of a batch that waits for its signature, with the person's own passkey over that batch and line (`{ credential }`, the challenge from the batch's `removals`): `{ removed, proposal }`, the others as a new batch to sign, or null. Pays nothing; `batch.line_removed` in the audit log, every owner told. 409 `not_a_batch`, `not_waiting`, `not_in_batch`, `may_be_paid`; 403 `bad_signature`, `not_your_key`, `cooling_off`. |
| `POST /v1/engine/proposals/{id}/release` | approve | A session only, never a key, with a fresh passkey check (`x-purser-step-up`; it proves who asks, it approves no terms). Releases an approved payment held because the confirmation of what was signed reached no alert target (security review, 30 Nov): it is then paid when its cancel window ends, at once when that has passed. `{ released, status, settled }`; `payment.hold_released` in the audit log, every owner told. 409 when it is not held, or while a channel is still being told (ten minutes at most); 403 `pilot_ended` after a pilot's last day. |
| `POST /v1/engine/emergency-stop` | approve | A session only, never a key (the CFO, or an owner of a company with no CFO). `{ on: true }` pulls the emergency stop, `{ on: false }` lifts it: `{ proposal }`, a policy change the CFO approves with the passkey; nothing changes before that. On, nothing of the company is paid: proposals already filed stay, every executor refuses before each create at the bank, the agent pays nothing alone, no card is issued, unfrozen, raised or tested. `GET /v1/engine` says `emergency_stop: { on, since, proposal_id }`; both changes are `policy.changed` in the audit log and told to every owner. 409 when it already stands as asked. |
| `POST /v1/engine/payment-stop` | read | Since 22 December: a session only, never a key, and not a sign-in at Google, Microsoft, GitHub or Apple ([person-stop.md](security/person-stop.md)). `{ on: true }`: an owner, or whoever may approve, stops every payment at once, also before anyone has a signing key; answers `{ stop, already, sent, files, waiting }`, where `sent` is what the bank already has and is not called back. A second stop while one stands is the same stop. `{ on: false }`: whoever may approve asks to start again; answers `{ proposal }`, a policy change that names exactly this stop, and nothing changes until it is approved with the passkey. 409 `no_approval_key` when nobody has a signing key yet. `GET /v1/engine` says `person_stop` while one stands. |
| `POST /v1/engine/proposals/{id}/approve` | approve | A session only (the CFO, or an owner of a company with no CFO). `{ terms_sha256, credential, pq? }`: the passkey's signature over the proposal's challenge, and, once the company bound a post-quantum leg, that leg's signature over the same (`pq`; either alone is refused). Answers `{ status, message, settled }`; only `approved` pays, on the stand-in bank. A payment of an invoice held as a possible copy of another supplier's is refused before any signature is taken or stored: 409 `copy_held`. A key that is not the signed-in person's own is refused before anything is stored: 403 `not_your_key`. A key still in its cooling-off is refused: 403 `cooling_off` with `cooling_until`, nothing paid, told to the owners. For a test company of the hands-on demo the approval is stored and the payment held (`{ status: "approved", message, settled: null, held: true }`): it is paid through `POST /v1/engine/proposals/{id}/pay`. A `terms_sha256` other than the proposal's is refused before the signature is read. 404 for a proposal the company's engine does not hold. |
| `POST /v1/engine/proposals/{id}/retry` | admin | Try again: a payment that was approved but whose execution failed while its payout may be at the bank (its answer was lost, say), or that the executor refused before it began (approved while the emergency stop was on, say), is run once more by the executor's own resume path, which looks a payout written before the failure up by its request id and never pays twice. A payment to a supplier on its local route (`supplier_payment`) runs again only while it is APPROVED and the executor refused it before it began (held for its call-back, say) or its window is over, every check asked again; one FAILED or EXECUTING is not (its open payout is the hourly reconciliation's and a person's). An approved payment whose run never began at all (the bank could not be read) runs too (22 Dec 2026). With the body `{ never_left: true }`, which the payment's page sends, it is refused while a payout of it may be at the bank: after an answer that never came, nothing is sent again from the page. One whose time to pay passed answers 409: it needs a new signature. Never run here: a payment in its cancel window or held for its confirmation, a line of a signed batch, an approval held for its Pay step. Answers `{ status: "retried", message, settled }`; 409 with the engine's reason when there is nothing to retry (paid, never approved, refused, or failed before anything was sent: that payment is closed, and its invoice is filed and signed again); 404 for a proposal the company's engine does not hold. |
| `GET /v1/engine/airwallex` | read | Which bank each invoice was planned and paid at (the Airwallex sandbox or the simulated bank, test money either way), with Airwallex's ids: the payee's beneficiary id, the payee's bank check, the quote and conversion for a shortfall, the transfer (id, request_id, status, signed hash), a batch; the caps used today; the labels of every fallback. |
| `POST /v1/engine/invoices/{id}/supplier` | admin | A new supplier from an invoice waiting for one (a session only): `{ how, street, city, postcode }`. The payee's bank is asked whether the account carries the supplier's name, then a payee_add waits for the CFO's passkey; signed, the supplier is added at the bank. 409 with the reason and the check when refused. |
| `POST /v1/engine/batch` | admin | Pay all ready: `{ invoice_ids }` (1 to 20). Each is planned on its own terms, then one batch proposal waits for one passkey signature over its totals and lines; at Airwallex it runs as one batch transfer. 409 when none could be planned. |
| `POST /v1/engine/deposit` | admin | Money in (a session only): `{ amount }` up to 500.00 USD, a deposit on the bank's simulation into the company's USD account, booked as a payment that names no invoice (held in suspense). Test money. |
| `POST /v1/engine/sync` | admin | Follow the payments, book, archive and feed the read model again; safe to repeat. |
| `GET /v1/engine/events` | read | What the engine did, oldest first: `?after=<seq>&limit=<1 to 200>`; `{ items, next }`. At most 2 reads a second per company, counted in its object: past that 429 `{ error, code: "slow_down", retry_ms }`. |
| `GET /v1/engine/vault` | read | The archive's files as its indexes list them: `{ files }`. |
| `GET /v1/engine/vault/file` | read | One file of the archive, `?path=` as the list gives it; 404 for a path the index does not list. |
| `GET /v1/engine/proposals/{id}/dossier` | read | One payment's authorisation dossier (a proposal's id, or its invoice's): the payee and amount, the exact terms and their hash, who signed them (passkey id and label) and when, the CFO policy in force, the checks that ran, the transfer's id and status, the audit rows with the chain head and the latest signed checkpoint, and how to check it offline; `{ dossier }`, or an A4 PDF with `?format=pdf`. Read only ([dossier.md](dossier.md)). |
| `POST /v1/engine/shadow` | read | Shadow mode: past paid invoices as a CSV body (`Content-Type: text/csv`, at most 2 MB) replayed through the checks under the company's CFO policy in force; `?alone_limit=` for this replay only; `{ report }`, or a page with `?format=md` or `html`. Code only: no model, no rail, nothing written ([shadow/README.md](shadow/README.md)). |
| `POST /v1/engine/bank-statements` | read | An owner (admin: an owner's session or an admin key) or the approver (approve) only; anyone else 403 before the body is read. camt.053 reconciliation: a statement of the company's own account (`Content-Type: application/xml` or `text/xml`, at most 4 MB). Each debit is matched to a FILED bank file payout only on the exact EndToEndId, amount, currency and creditor IBAN: booked, pending, returned, or flagged (`amount_mismatch`, `currency_mismatch`, `iban_mismatch`, `unknown_end_to_end_id`, `duplicate_booking`, `return_reversed`, `conflicting_restatement`, `booked_before_file`); `{ statement }`. The importer (the person or the key) is named on every audit row. The same statement again records nothing (`again: true`). It moves no money, resends nothing and changes no payout; 400 with the reason for a DOCTYPE, an entity, a bad amount or another account; 403 `agreement_missing` before the company's signed pilot agreement is recorded, unless Purser already made a bank file for it ([integrations/camt053.md](integrations/camt053.md)). |
| `GET /v1/autopilot` | read | The company's nightly autopilot runs, newest first (`?limit=` 1 to 90, default 14): each night the engine is synced and a digest written (invoices by status, the overdue ones, payments waiting for an approval, both hash chains). It never pays. 404 when the cloud runs no engine. See [Cloudflare's platform](#cloudflares-platform-cloudsrcedge). |
| `GET /v1/stats` | anyone | The cloud's own counters per day, UTC, across every company, with no company's id or amount (`?days=` 1 to 90, default 14): requests, refused, rate_limited, errors, uploads, payments_filed, approvals, engine_refusals. 404 when the counters are off. |
| `GET /v1/engine/samples` | read | The hands-on demo's sample invoices (test invoices, fake), in the tray's order: `{ items: [{ key, title, filename }] }`. Each title says what the visitor does, never what the engine will answer. |
| `POST /v1/engine/samples/{key}` | admin | A sample through the engine's inbox, as an upload of its PDF; answers as `POST /v1/engine/documents`. 404 for a key that is not a sample; 400 in the engine's words when refused (a test company holds at most 8 documents, whatever route brings them). |
| `POST /v1/engine/invoices/{id}/clear` | admin | A test company's sandbox override of a hold: a possible duplicate by the same total is cleared with the inbox's own person's path (kept per pair and in the audit log), then checked again; `{ invoice }`. Nothing is paid before the passkey signs the exact terms; in production a second person reviews it. 409 with the engine's reason for any other hold (a number match, an exact duplicate, new bank details, a new supplier). |
| `POST /v1/engine/invoices/{id}/reject` | approve | A test company's Reject of a held invoice: the inbox's own rejection, its reason kept; `{ invoice }`. Nothing is paid. 409 when it cannot be rejected (paid, or waiting for the passkey). |
| `GET /v1/engine/suppliers` | read | The suppliers the company has on file, as the engine's seed recorded them: `{ items: [{ key, name, iban, bic }] }`. Their IBANs are published test IBANs, not anyone's account. |
| `POST /v1/engine/compose` | admin | "Write your own" (a test company of the hands-on demo only): `{ supplier_key, invoice_no, amount, issue_date, due_date, iban }` and, optionally, `payee_name` (the payee's name as printed; the supplier's on file without it), `currency` (EUR or USD) and `note` (one line of at most 240 characters, printed as typed), checked (EUR 1.00 to 5,000.00 with two decimals; dates within 60 days of today; an IBAN with a valid mod-97 check), written in the sample's layout, rendered to a PDF inside the engine and filed through its inbox. Answers as `POST /v1/engine/documents`; a refused field is 400 `{ code, message, field }`. The typed text stays in the company's own ledger and is never logged. |
| `GET /v1/engine/proposals/{id}/terms` | read | A proposal's exact terms as the passkey signs them: `{ proposal_id, status, terms, canonical, terms_sha256, approved, expires_at }` (the canonical JSON and its SHA-256, the signature's challenge). For a signed-in person who may approve, never a key: also `payee_on_file`, the supplier's whole account number on file (`match` with `account`, `differs` or `none`), shown beside the terms and never part of what is signed. |
| `POST /v1/engine/proposals/{id}/pay` | approve | The hands-on demo's one pay route (a test company only; at most 16 KB, 30 a company): `{ terms, credential, pq? }` (`pq`: the post-quantum leg's signature, when the company bound one), the terms to pay (only `amount`, `currency`, `beneficiary_name`, `iban_last4`, `bic` and `invoice_no` may differ from the signed ones, else 400) with the signature the browser made at the approval. Two layers answer, always both: the product's verifier on that signature over the sent terms, and the executor's own gate asked with the sent terms written into the payment instruction, inside a transaction that is always rolled back. Only when both say yes is the held payment run, from the stored terms, on the simulated bank (test money). Answers `{ outcome, layers, signed_sha256, sent_sha256, changed, transfers_before, transfers_after, sandbox_calls, settled, request_id }`; `outcome` is `paid`, `refused`, `paid_once`, `not_signed`, `expired` or `failed` (the retry route runs a failed one again). When paid on purser-try, `airwallex_payout` says what the Airwallex sandbox did with the signed payment: one test-money transfer (`transfer_id`, `status`, `request_id`, the signed `terms_sha256`), or why the simulated bank alone paid (`source: "simulated"`, `reason`); off until the switch `awx_payout` is on. |
| `POST /v1/engine/proposals/{id}/payout/simulate` | admin | Sandbox: move to PAID (a test company of the hands-on demo only): the proposal's Airwallex sandbox transfer moved by the sandbox's own simulation to `SENT`, then `PAID`; no money anywhere. Answers `{ ok, note, reason? }`: `in_approval` (it waits for a person in Airwallex), `switched_off`, `no_transfer`, `refused`, `unavailable`, `timeout`. |
| `GET /v1/engine/export` | read | The company in the product's sync format, as a file (`purser-test-company.json`): `{ format: "purser.cloud-sync/v1", company, made_at, batches }`, the batches a runner's push sends (the invoices with their documents, payments, transactions, the ledger and the audit log). No archive files. At most 5 MB; a test company may download it 5 times. |
| `GET /v1/engine/export.pdf` | read | The same records as an A4 PDF a person reads (`purser-test-company-records.pdf`, 14 Nov): a cover with the totals, each invoice with its trail (read, checked, signed with the passkey, paid, booked), the journal with its totals per currency, the audit log and the documents' and signed terms' SHA-256. Built by the engine from the export alone. A test company may download it 5 times. The JSON export is printed with a 2-space indent and starts with a `readme` field that says what the file is. |
| `POST /v1/try/start` | anyone | The hands-on deployment only (`HANDS_ON=on`; 404 elsewhere). A test company of your own on the engine, test money on a simulated bank, deleted after 24 hours: `{ token? }` (an event or jury token). Answers 201 `{ tenant, session, visitor_token, expires_at, session_expires_at, company, pool, mode }`; 429 `{ code: "limit" }` past a limit (per keyed address and per pool and day); 503 `{ code: "paused" }` while the switch `starts` is off. With the switch `turnstile` on, it also needs `{ turnstile }`, a Cloudflare Turnstile token that siteverify accepts (403 `{ code: "turnstile" }` otherwise; see "Cloudflare Turnstile before a start" below). Like the renewal and every write of a test company, it must carry this site's `Origin` (the demo's own page); a program without one gets 403. |
| `POST /v1/try/session` | anyone | The hands-on deployment only. `{ tenant_id, visitor_token }`: a fresh 15-minute session for that test company; `{ session, expires_at, company_expires_at }`, or 410 `{ code: "gone" }` once it was deleted. Limited per company (30 a minute), never per address. |
| `POST /v1/try/admin` | platform admin | The hands-on deployment's controls: `{ op: "get" }` (the switches, today's counters), `{ op: "set", key, value }` (one switch, refused past its ceiling; logged without the token), `{ op: "token", pool, until }` (an event or jury token, shown once; only its hash is kept). |
| `POST /v1/try/challenge` | anyone | The hands-on deployment only. The bot check before a start: `{ required: false }` while the switch `bot_check` is off; else `{ required: true, challenge, difficulty, expires_at }`, an HMAC-signed challenge (secret `TRY_BOTCHECK_SECRET`) of 12 to 20 leading zero bits of SHA-256, harder as more companies start. The browser sends `{ proof: { challenge, nonce } }` with `POST /v1/try/start`; a missing, wrong, expired or reused answer is 403 `{ code: "bot_check" }` before any company exists. Switched on with no secret: 503 `paused`. |
| `GET /v1/try/counter` | anyone | The hands-on deployment only, switch `counter`. `{ played, caught, signed, without_signature, since, counted_at, line }`, counted from hourly totals with no ids; `without_signature` is counted, never typed. Up to 60 seconds old. |
| `POST /v1/try/feedback` | anyone | The hands-on deployment only, switch `feedback`. `{ choice: useful, unclear or broken, note? }` (at most 200 characters kept). One row with the hour, the choice and the note: no id, no address, no browser. 3 an hour per network, 300 a day. Read only on the owner's page. |
| `GET /v1/try/ops` | anyone | The hands-on deployment only. The owner's page: it holds no figure, signs in with the admin's passkey (kept in the page's memory only) and reads the aggregates below; a line on it sets a switch through `POST /v1/try/admin`. |
| `POST /v1/try/ops` | platform admin | The owner's aggregates: starts and finishes in the last hour and day, errors by kind, p50 and p95 latency (bucket bounds), Claude spend today against its caps, who read the invoices, the switches (tokens as a count) and the feedback box. No addresses, no ids. Read only. |
| `GET /v1/try/stage/stats` | anyone | The hands-on deployment only. Stage mode's wall for the finals ([finals/stage-mode.md](finals/stage-mode.md)): `?since=` (ISO 8601, at most 24 hours back). The event pool's counts (started, read by Claude, signed, paid, changed and refused) and an anonymous ticker, from the engine's own answers; no company, name, id or address. Zeros while the event pool is off. About 2 seconds old; 120 a minute per address. |
| `POST /v1/try/stage/qr` | anyone | The hands-on deployment only, from this site's own page. `{ token }`: the QR code of `/try?pool=event#e=<token>` when it is a live event token (checked by its SHA-256, kept nowhere); else 400 `not_event_token`. |
| `GET /v1/try/books/effect` | read | The hands-on deployment's books screen, switch `books_effect`: `?invoice_no=&vendor=`. P&L and the VAT overview before and after that invoice's entries, computed by the ledger's report code over the company's posted lines (`effect`, null until booked), and `t0`, the T0 row labelled as a recorded run (nothing is sent to T0 from a test company). |
| `GET /v1/try/scenarios/{seed}` | read | The hands-on deployment, switch `scenarios`: the scenario a seed picks (`{ seed, id, title, company, files }`), without its right answer. |
| `POST /v1/try/negotiate` | admin | The hands-on deployment (a test company only): Purser's Sourcing agent and a simulated supplier's agent (both Claude) negotiate an early-payment discount on a test invoice of Bergtex Textil GmbH (or `{ invoice_id }`: the visitor's own payable invoice from a supplier on file), at most 4 turns; `?stream=1` answers a line a turn, each through the CFO's rails in code. `{ mode, label, reason, scene, bounds, rules, turns, outcome, agreement, canonical, sha256, compose }`; Claude off, capped or failing: the recorded negotiation, labelled. 3 a company. |
| `POST /v1/try/negotiate/agreed` | admin | The hands-on deployment (a test company only): a negotiation's agreed terms, `{ agreement_sha256, compose, turns, invoice_id? }`. Files the agreed invoice and records what was negotiated with it (original and agreed amounts, discount, the agreement's SHA-256, turns), which the proof file carries beside the signed terms. With `invoice_id` (the visitor's own invoice in /try) the agreed invoice replaces it: the original's unsigned payment can no longer be signed, and it leaves the books with that reason, its accrual reversed. Only terms that fit the invoice (same supplier and account, the agreement's reference, less, by its due date). Answers `{ invoice, superseded }`. |
| `GET /v1/try/negotiate/recorded` | anyone | The hands-on deployment: the recorded negotiation on the seeded scene, written in advance and labelled as such, checked by the rails live; for a visitor the live path turned away (a start limit, a pause). Nothing to sign. `?why=limit\|paused\|start`. |
| `POST /v1/ask` | anyone | Ask Purser, the public chat (`/ask`, and the floating button `/ask/button.js` on the console; cloud/src/ask/). `{ question, history?, attachment? }`: one question about Purser, answered by an agent (Claude Haiku, adaptive thinking, low effort) with READ-ONLY tools only: `search_docs` over the repository's public docs (a knowledge pack built from README, llms.txt and docs/ by `npm run cloud:ask-pack`), the MCP server's reading tools over the demo company (made-up data, read only; never a real or signed-in company), its agents and limits, and the recorded runs. No tool pays, approves, proposes, changes a limit or writes. At most 5 rounds (4 with a file), 4 reads a round and 10 a question. Streamed one JSON object a line (`meta` with the passages used, `step` for each read, `source`, `delta`, `reset`, `done` with the sources cited). `attachment` is one PDF, CSV, text, PNG, JPEG, WebP or GIF file of at most 5 MB (base64), checked in code (type and bytes), its tokens counted before it is asked about (at most 40,000), sent to Claude in that request and kept nowhere. An order to pay, approve or change a limit and any instruction aimed at the assistant are answered by code. Every sentence is checked before it is sent (no secret, no link outside Purser's sites, no figure the sources do not hold, no claim to have acted; a figure from an attached PDF or picture is let through and marked as Claude's reading). Claude only under the switches `claude` and `ask` and the caps `cap_day_micros_ask`, `cap_ask_addr_micros` and `cap_all_micros`, each question reserving its worst case first and settled at its cost; otherwise the docs alone, or code reads the demo company's records for a records question, labelled, and the page says "docs-only mode". 6 a minute and `ask_per_address_hour` an hour per address (429 `limit`), `ask_per_day` for everyone. Keeps hourly counts only (`ask_tally`), never a question, an answer or a file. |
| `POST /v1/ask/company` | read | Ask Purser for a signed-in company (10 Dec, X-PLAN-109, X-PLAN-113, X-PLAN-115; cloud/src/ask/routes.ts): the same agent over the company's own books, READ-ONLY tools that read through the tenant's id only (no tool pays, approves, proposes or writes; an unknown tool is refused). Every read and every answer is audited in the company's security events (`ask.tool`, `ask.answer`: who, which tool, SHA-256 of the question, never its text). Earlier turns are screened; account numbers are masked; quotas per person and per company; the company's own kill switch (503 `ask_off`). Each live answer carries the model and SHA-256 of the prompt it ran on. Before the company's signed pilot agreement is recorded no model is asked: code answers from the company's own records, without a model ([agreement-gate.md](pilot/agreement-gate.md)). The demo guest is refused (403 `guest`). Its money, its questions a day and its turns are partly kept apart from the public chat's (24 December): visitors stop at three quarters of the chat's day, of all time and of the actions in flight, so they cannot use up what a company needs; the totals the owner sets hold for everyone together. |
| `POST /v1/ask/company/check` | read | Whether these words are an answer Ask Purser gave this company (25 Dec, X-PLAN-064; cloud/src/ask/check.ts): `{ text }`, exactly the words shown, at most 20,000 characters. `{ on_record, answer_sha256 }` and, when they are, when, on which model and prompt, and which signed checkpoint of the company's security events covers it (Ed25519 and ML-DSA-65), or why none does yet. The words are not kept, and who asked is not said. It says the answer was given, never that it is right. |
| `GET /v1/ask/settings` | read | Whether Ask Purser answers for this company, and its quotas (`ask_settings`). |
| `POST /v1/ask/settings` | admin | Switch Ask Purser on or off for this company: `{ live: boolean }`. A signed-in owner after a fresh passkey assertion, never a key; recorded (`ask.switched_on`, `ask.switched_off`) and told to every owner. |
| `POST /v1/try/scenarios/{seed}` | admin | Plays that scenario in your test company: its invoices (test invoices, fake) through the engine's inbox in order. `{ seed, id, title, company, setup, answer, decided, expect }`: the engine's answer to the last invoice, what it means (refuse, ask a person first, or pay after your signature) and the right answer. |

</details>

The `/v1/engine` routes are the company's engine behind the API (`cloud/src/engine/routes.ts`): the same inbox, checks,
approval and executor a runner has, on **test money only** (a stand-in bank; no payment reaches a real bank). The
company is always the caller's own. The deploy's entry point is `cloud/src/entry.ts` (the Worker and the engine's
Durable Object, `CompanyEngine`). The routes answer 404 unless the Worker has the `ENGINE` binding and the var
`ENGINE_MODE=test_money`. With both, each company's engine runs in its own Durable Object on its own SQLite
(`cloud/src/engine/object.ts`), which keeps its ledger, its documents and its stand-in bank. The engine in
`cloud/src/engine/node.ts` keeps each ledger in memory and is used by the tests only. With the var `ENGINE_CLAUDE=on`,
the key and the owner's switches, the engine reads with Claude under hard caps (`cloud/src/engine/claudeAccess.ts`,
`cloud/src/engine/spend.ts`); otherwise the parser reads. A reading's row carries the model and its cost; its request id
is present in live records, and null when the SDK runs over a stand-in fetch (the tests).

A deployment without R2 leaves the `DOCS` binding out (`cloud/wrangler.try.jsonc`, the engine's deployment of its own,
`purser-try`). The Worker then keeps every document it would put in R2 (the read model's documents, the archive under
`t/<company>/vault/`, e-mails, staged exports) in D1 instead, in the tables `cloud_blobs` and `cloud_blob_parts`
(`cloud/src/blobsSql.ts`): base64 in parts of 600,000 bytes, a document's header row written after its last part, so a
write that fails half way leaves nothing to read. `GET /v1/health` then reports the D1 store under `r2`.

### Headless Purser (13 Dec 2026, docs/headless.md)

Asks from an AI, a chat, an e-mail or an ACP checkout only RECORD: a pending row with the exact terms and their SHA-256; the CFO files one and approves the engine's proposal with Face ID. Only the CFO approves; a delegation the CFO signs is a record of who may prepare, never an approval.

| Endpoint | Scope | What it does |
|---|---|---|
| `POST /v1/headless/asks` | propose | An AI or an integration asks (the propose scope; a read-only key is refused, 403): { kind: payment \| supplier \| limit_change \| rule \| pause_agent, terms } (src/headless/terms.ts, parsed strictly; memos and names are data). Answers 201 { ask } with its terms, their SHA-256, and the CFO app's signing link; executed is always false. 30 a minute per key, 300 an hour per company. Terms from an invoice of the company's own (extracted) and a new supplier are 403 agreement_missing (or another code of docs/pilot/agreement-gate.md) until the company's signed pilot agreement is recorded, as an upload is; nothing is stored. |
| `GET /v1/headless/asks` | read | The company's asks, newest first (at most 200; ?status=waiting\|filed\|rejected\|expired): each one's terms, SHA-256, source, status and links. Reads only. |
| `GET /v1/headless/asks/{id}` | read | One ask: its exact terms, their SHA-256, where it came from, where it stands, the engine proposal it was filed as (with the approval screen's link). Another company's ask is 404. |
| `GET /v1/headless/asks/{id}/ap2` | read | A payment ask as AP2-shaped intent and cart mandates, labelled "AP2-shaped, not AP2's wire format" (no Verifiable Credential, no SD-JWT). 404 for another kind or another company's ask. |
| `POST /v1/headless/asks/{id}/file` | approve | The CFO, signed in (the approve scope; a key is refused), files a waiting ask into the company's engine as its own proposal: an invoice's payment, the emergency stop (stop all agents), a limit as a policy change (a loosening needs a fresh passkey check). Answers { ask, proposal (id, status, terms_sha256), approve_link }: the CFO then approves those exact terms with the passkey on /approve/{id}. Nothing is approved here. 409 with a code for what the engine does not take from an ask (needs_invoice, person_only, one_agent, unmapped_rule, acp_not_payable) or under the emergency stop. |
| `POST /v1/headless/asks/{id}/reject` | approve | The CFO, signed in (the approve scope), rejects a waiting ask: nothing comes of it. |
| `POST /v1/talk` | read | Any AI, or a person by voice, talks to Purser (the read scope; an ask needs the propose scope): { message }, typed or spoken (the console's microphone sends the browser's transcript, never audio). A fixed grammar reads it in English or Dutch (pay invoice X, what is waiting, brief, would €1,250 to a new supplier pass?, stop all agents, rule: ...); an optional model is asked only when the grammar finds nothing, and its answer is parsed with zod. Reads and dry runs answer from the records and the default rules; a sentence that would make an ask needs the propose scope (403 propose_scope otherwise) and becomes an ask with a signing link. Never approves; executed is always false. |
| `POST /v1/headless/slack` | anyone | Slack's slash command (/purser): the request's signature is verified first (v0 HMAC with the signing secret, timestamp within five minutes; 401 otherwise), then the form is parsed. A workspace the company linked gets read answers and asks; an unlinked one, a sentence. Never approves. 30 a minute per workspace. |
| `POST /v1/headless/teams/{company}` | anyone | A Microsoft Teams outgoing webhook for one company: Authorization: HMAC over the raw body with that company's token is verified first (401 otherwise), then the message is parsed with zod. Read answers and asks only; never approves. 30 a minute per company. |
| `GET /v1/headless/channels` | admin | The company's linked Slack workspaces and Teams teams (their ids, who linked them, when). |
| `POST /v1/headless/channels` | admin | A signed-in owner, with a fresh passkey check, links a Slack workspace (its team id) or a Teams team to the company: { channel: slack \| teams, external_id }. 409 when that workspace is linked to a company already. |
| `POST /v1/headless/channels/{id}/remove` | admin | A signed-in owner unlinks a chat workspace: its messages get nothing from then on. |
| `GET /v1/headless/email-senders` | admin | The company's ask-mail allow-list (senders kept as SHA-256 of the lower-cased address, with a masked form) and the address: <slug>+asks@<MAIL_DOMAIN>. |
| `POST /v1/headless/email-senders` | admin | A signed-in owner, with a fresh passkey check, adds a sender to the ask-mail allow-list: { email }. Mail from it that passed SPF/DKIM/DMARC becomes a payment ask once the engine reads its PDF; mail from anyone else is a quarantined note. |
| `POST /v1/headless/email-senders/{id}/remove` | admin | A signed-in owner removes a sender from the ask-mail allow-list. |
| `GET /v1/headless/quarantine` | admin | Quarantined notes: mail to the ask address from a sender not on the list, unauthenticated, without a PDF or over the day's limit (the sender as SHA-256, the reason, when). Nothing of it was kept or filed. |
| `POST /v1/headless/acp/checkout-sessions` | propose | An Agentic Commerce Protocol checkout as a proposal source (the propose scope): { checkout_session (as the merchant returned it), merchant? }. Read strictly (status ready_for_payment, a total, line items); answers 201 { ask } of kind payment. Purser does not complete an ACP checkout: it holds no delegated payment token and calls no merchant. 403 agreement_missing (or another code of docs/pilot/agreement-gate.md) until the company's signed pilot agreement is recorded. |
| `GET /v1/headless/delegations` | read | The CFO's delegations: deputy, most per ask, currency, window, terms SHA-256, status (active, expired, revoked). |
| `POST /v1/headless/delegations/draft` | approve | The CFO, signed in, asks for a delegation's terms: { deputy (a person of the company, not a viewer), max_cents, currency, days (1 to 30) }. Answers the terms, their SHA-256 and the challenge the passkey signs, SHA-256("purser/delegate/v1" \|\| terms_sha256): never a payment approval. Stores nothing. |
| `POST /v1/headless/delegations` | approve | The CFO signs a delegation: { terms (a draft of the last 15 minutes), credential_id (the CFO's own passkey), assertion }. A record of who may prepare; it never makes the deputy an approver (only the CFO approves). |
| `POST /v1/headless/delegations/{id}/revoke` | read | An owner or the CFO, signed in, revokes a delegation for good; the deputy is refused from then on. |
| `POST /v1/headless/auditor-links` | read | An owner or the CFO, signed in, with a fresh passkey assertion (`x-purser-step-up`), makes an auditor's read-only link: { days (1 to 30), label }. Answers its url once: /v1/headless/audit/{token}, signed (HMAC) and bound to this company and its row. Every owner is told, without the url (`auditor_link.made`). It ends when its maker is deactivated, erased or given another role. |
| `GET /v1/headless/auditor-links` | read | An owner or the CFO, signed in, reads the company's auditors' links: label, who made it, when it ends, and whether it is active, expired, revoked or ended (whoever made it is no active owner or CFO any more). Never a url. |
| `POST /v1/headless/auditor-links/{id}/revoke` | read | An owner or the CFO, signed in, ends an auditor's link at once, whoever made it. Every owner is told (`auditor_link.revoked`). |
| `GET /v1/headless/audit/{token}` | anyone | The auditor's view, by the signed link alone: the company's asks (canonical terms and SHA-256 to recompute), the CFO's delegations (terms, hash, challenge, public passkey to verify), payments and refusals. Read only; an altered, ended, revoked or another company's token is 404. 30 a minute per address. |
| `GET /v1/headless/stats` | read | The CFO app's Stats from the company's records: cash on the stand-in bank, paid today (count and integer cents per currency), waiting for the CFO (asks and payment proposals), refused, the emergency stop. Test money only; with no engine in the cloud, no figures. |
| `GET /v1/headless/brief` | read | The CFO app's Daily brief: the day in a few sentences from the same records as /v1/headless/stats. |
| `GET /v1/headless/push` | read | Whether Web Push is on for the CFO app (VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY set) and the public key a device subscribes with. |
| `POST /v1/headless/push/subscriptions` | read | A signed-in person's device subscribes to Web Push: { endpoint (a push service's https URL: Apple, Google, Mozilla or Microsoft), keys: { p256dh, auth } }. Only an approver's devices are told, and only "N waiting for your Face ID". |
| `POST /v1/headless/push/subscriptions/{id}/remove` | read | A signed-in person removes one of their devices from Web Push. |
| `GET /v1/headless/accounting` | read | The accounting sync adapters (Exact Online, Xero, NetSuite): each one's status, "not connected" until a company adds its own credentials. No credentials are held for any company. |
| `GET /v1/headless/kyb` | admin | The company's KYB in the sandbox (labelled: no register checked, no document uploaded, nothing sent): company details, beneficial owners, document placeholders, status. |
| `POST /v1/headless/kyb` | admin | A signed-in owner saves the sandbox KYB: { company: { legal_name, registration_no, country, address }, ubos: [{ name, ownership_pct, country }] }. Status sandbox_complete once an owner is named; a practice form, never a verification. |
| `POST /mcp/headless` | read | Headless Purser as an MCP server (docs/headless.md): propose_payment, add_supplier, propose_limit_change, propose_rule and pause_agent_request, each of which only makes an ask (exact terms, their SHA-256, the CFO app's signing link) and executes nothing; the CFO files it and approves with the passkey. A Claude connector token made to propose (a reading token lists no tool and is refused each one); never the demo company's or a submit-only token. 30 asks a minute per token. |

### The transactions register

`GET /v1/transactions` lists every money movement the runner knows, on every rail, newest first. The runner derives the
register from the rails' own records (`src/money/register.ts`) and pushes it with `npm run cloud -- push`, after
bringing its ledger up to date, so each row arrives reconciled against the books.

| Filter | Values |
|---|---|
| `rail` | `airwallex_transfer`, `airwallex_fx`, `airwallex_card`, `airwallex_airi`, `airwallex_receipt`, `metal`, `metal_clearing` |
| `currency` | `EUR`, `USD`, `GBP`, `USDZ` (Alta testnet) … |
| `from`, `to` | days, `2026-11-01` |
| `reconciliation` | `matched`, `missing_booking`, `missing_rail_record`, `amount_mismatch`, `not_applicable` |
| `moved` | `true` (money moved) or `false` (refused, declined, failed, aborted: never counted) |

A row: `id`, `at`, `direction` (`in`, `out`, `internal`) and `flow` (`in` or `out` of the account it touched), `rail`,
`description`, `counterparty`, `counterparty_account` (last four only), `amount`, `currency`, `eur_equivalent` (only
when a euro amount is recorded), `fee`, `moved`, `status_words`, `invoice` (the inbox id and the supplier's own number),
`approval` (the authority, the proposal, decision, method, when, the signed terms hash), `booking` (the ledger entries,
their accounts and what their bank lines add up to), `proof` (the Airwallex id or the transaction hash),
`reconciliation` and `flags` (`no_approval`, `no_booking`, `no_proof`, `amount_mismatch`, `booked_not_moved`).

`GET /v1/transactions/summary` gives totals per currency of money that moved only (in, out, between own accounts, fees)
and the checks: movements not reconciled, without approval, without booking or proof. `GET /v1/transactions/export.csv`
is the same rows as CSV (what a spreadsheet would run as a formula gets an apostrophe, also after a `;` or a tab inside a cell: `src/lib/csv.ts`, the one guard every CSV export uses). On the runner the same
register is the Transactions page of `npm run payables` (`/transactions`) and `/api/payables/transactions`.

From the runner: `npm run cloud -- push` and `npm run cloud -- mail`, with `PURSER_CLOUD_URL` and `PURSER_CLOUD_KEY`
(a key with the `sync` scope) in the environment. Set `PURSER_INBOX_ADDRESS` to the company's address
(`<slug>@<domain>`) and the payables page shows it ("Mail invoices to …"); unset, or not an e-mail address, it shows
nothing.

**Passkeys are never pushed.** A push carries bookkeeping only; a sync key cannot add a sign-in credential (security
review of 8 November: before, a sync key could push a passkey for the owner and sign in as the owner). A person enrols
in the cloud: an owner starts an enrolment (`POST /v1/users/{id}/enrolment`), hands its secret to that person, and the
person's new passkey signs that secret (`POST /v1/auth/enrol`). For a new company the starter key may start the
first owner's enrolment; once any owner has a passkey, only a signed-in owner may start another owner's.

**The starter key and invites (red team round 5).** The key the platform hands a new company is a starter key: it lasts
a week, can only say who it is, name the company and start its own owner's enrolment (anything else is 403), and the
first owner passkey revokes it in the same write. When it ran out before anyone started, the platform admin makes a new
one on the operator's page (`POST /v1/admin/tenants/{id}/starter-link`), which ends the older one and every sign-in made through it. Each enrolment records who started it (a key or a signed-in person,
and whether that was a signed-in owner); when it is redeemed, the starter must still be live, and an owner's passkey
that no signed-in owner started still needs no owner to have one, both checked at commit. A new invite for a person
cancels their unused ones; revoking a key cancels the invites it (and the keys it made) started; erasing a person
cancels their own pending invites and the ones they started. Settings lists each person's passkeys; a signed-in owner
removes one, which ends that person's sessions, and the company's last owner passkey cannot be removed (checked at
commit, so two owners removing each other's at once leave one). Addresses mail systems and certificate authorities
write to (postmaster, admin, abuse, …: `RESERVED_SLUGS`) are refused, and a purged company keeps its address, never
reissued. `test/rt5-cloud.test.ts`.

**Sessions and keys end on time and on events.** A person's session ends once it sat idle too long or 8 hours after
its sign-in, whichever comes first (12 Dec 2026, `cloud/src/auth.ts` `SESSION_IDLE_MS`, `SESSION_ABSOLUTE_MS`;
`cloud/src/sessions.ts` `touchSession`): idle means no request for 15 minutes for an owner or a CFO (who manage and
approve money and policy) and 30 minutes for an accountant, a viewer or an AP clerk. Each request the person makes moves
its idle end on (written to the session's row at most once a minute); a page's own background poll, marked
`x-purser-background: 1`, does not. Every answer says the seconds left (`x-purser-session-left`), and the console warns
two minutes before. How long a session lasts is all this changes: a money, policy, role or key change still needs a
fresh passkey check counted from the sign-in or the step-up itself (`stepUp.ts`, the token's own sign-in time), never
from the last request. The demo's guest and a /try test company keep a fixed 15 minutes. A session also ends at once
when the person signs out, is erased, deactivated or gets another role, or when the company is closed. Every key expires; erasing a person revokes every
key behind them, including keys made by their keys (each key records the person behind it, inherited down the chain).

**Throttling.** Sign-in routes are limited per address; failed keys and sessions are counted per address and, past 20
a minute, the address is turned away before any lookup. The address is Cloudflare's `cf-connecting-ip`, which the edge
sets and overwrites: behind any other proxy this header must not be trusted, and the limits would need the proxy's own.

## The console

The same Worker serves the company's console at `/` (`cloud/src/console.ts`): sign in with a passkey (no passwords),
the overview (inbox address, what is open, due, overdue, waiting and blocked, and what waits for the CFO), invoices and
each invoice (what Purser read, the checks, the timeline, the document), the transactions register with its filters and
CSV, the books (VAT overview per quarter, the journal) and, for owners, settings: people and their single-use passkey
links, API keys, and the export of everything; and, on its own Connections page (a tab since 21 Nov): every way in or
out of Purser from `GET /v1/connections`, each with its label and its guide, and links to `/connect-ai` and
[Connect Purser to anything](integrations/README.md). A new company's first run takes the starter key Purser hands over, makes
the owner's passkey, shows the inbox address and makes the runner's sync key with the one command to run; the starter
key can then be revoked from the same screen. The console reads and manages; it never pays: payments are approved on
the CFO's phone with Face ID, through the runner.

How it is kept safe: one page under a per-response nonce policy (no inline scripts, styles or handlers; `connect-src
'self'`); every value from the API is set as text, never as HTML (only the page's own icons go through `innerHTML`, and
a test holds it to that); the session is a bearer token in the tab's `sessionStorage`, gone with the tab and after 15
minutes, so there is no cookie for another site to ride on, and the Worker refuses any state change whose `Origin` is
not its own. An owner invites a person from Settings ("Add and invite", or "Invite" on a person): the Worker returns a
one-time link (its single-use secret in the URL fragment, which the browser never sends) and a QR code of it as SVG, drawn
where the link is made so the secret never goes back to a server; the page shows the code as an image, with a copy button.
It works once, for 30 minutes, in that company only (`test/cloud-console-invites.test.ts`). An invoice's PDF is drawn in a
sandboxed frame with an opaque origin (`/pdfview`, `sandbox allow-scripts` in its own policy too): the console fetches
the bytes and hands them over by `postMessage`; pdf.js, this origin's own copy from the Worker's static assets, parses
them in a worker (eval off, no XFA), draws up to six pages and stops after 15 seconds. The frame has no session, no
network but pdf.js, and cannot reach the console page; the console page parses no supplier PDF at all (red team round
5: a PDF bomb froze the tab that held the session). The download stays. `test/cloud-console.test.ts` checks the page and the routes; `test/browser/console.check.ts` runs the whole thing
in Chromium with a virtual passkey (CI, judge job).

## The hands-on deployment

`purser-try` (`cloud/wrangler.try.jsonc`, `HANDS_ON=on`) lets a visitor start a test company of their own on Purser's
real engine, from `POST /v1/try/start` (code in `cloud/src/try/`). Purser Cloud moves no real money. Its hands-on deployment runs the engine on test money and a simulated bank.

- **One object per company.** Each test company is a tenant of its own (`t_try_<16 hex>`) with one Durable Object running
  the product's engine on its own SQLite ledger: the same inbox, checks, approval and executor a runner has. The seed
  puts an opening balance of test money and two suppliers on file (their IBANs are published test IBANs); nothing else
  in a company is made up.
- **Test money on a simulated bank.** Every payment is made on a bank simulated inside the company's object. No payment
  reaches a real bank.
- **The invoice.** Five sample invoices, each chosen by what the engine answers when it reads it (`npm run cloud:samples`,
  held by `test/engine-try-world.test.ts`), or "write your own": the visitor's fields, checked, rendered to a PDF inside
  the object and filed through the inbox. At most 8 documents a company, PDF files only.
- **The held approval and the one pay route.** A test company's approval (its passkey over the SHA-256 of the exact
  terms) is stored and the payment held. `POST /v1/engine/proposals/{id}/pay` then tries the terms the visitor sends
  with the signature their browser made, through two layers that always both answer: the product's verifier on that
  signature over the sent terms, and the executor's own gate asked with the sent terms inside a transaction that is
  always rolled back. Only when both say yes is the held payment run, from the stored terms, on the simulated bank.
  A changed cent is refused by both and moves nothing (`test/engine-try-pay.test.ts`, `test/try-redteam.test.ts`).
- **Switches, pools and caps** (`POST /v1/try/admin`, table `try_switches`). Every switch fails closed: a missing row is
  off (`starts`, `claude`, `agents`, `rail_awx`, `rail_metal`, `own_upload`) or 0 (every Claude cap). Three pools:
  public, event and jury; event and jury tokens are made by the admin and kept as hashes only. Public starts are
  limited per address (an IPv6 address by its /64, kept only as a SHA-256 with a salt that changes each UTC day and is
  deleted after 48 hours) and per day; event and jury starts count against their own pool's day. Claude's spend is
  capped per action, company, address, pool and day, and in all (`cloud/src/engine/spend.ts`). A test company may call
  only the routes listed in `cloud/src/try/gate.ts`; its expired session counts against itself, never against the
  address, so one phone cannot turn away a room on the same Wi-Fi.
- **The sweep.** Hourly, every company past its 24 hours is wiped: its object, its rows and its documents.
- **The export.** `GET /v1/engine/export` gives the company in the product's sync format (`purser.cloud-sync/v1`): the
  invoices with their documents, payments, transactions, the ledger and the audit log; no archive files. Each audit row
  names the company it was written for inside its hash (`src/lib/ledgerTag.ts`), so another company's cloud takes the
  rest and refuses those rows.
- **What is not there:** real money; e-mail into a test company; the console's engine actions for a test company; a
  visitor's own file upload (switch `own_upload`, off); a live Airwallex payment (the sandbox leg is built only if its
  gate passes, and is then switched on separately).

What a public launch would still need: a bot check on the page (the proof of work and Turnstile are on the server, each
behind its own switch; see below), WAF rules at Cloudflare, a budget alert on the Claude key, the
sweep watched, and a limit tested against a hostile PDF on the deployment itself.

## Tested on D1 itself

`npm run test:d1` runs the cloud's tests (`test/cloud-*.test.ts`, `test/rt4-cloud-*.test.ts`, the credit-netting test) on
local D1: each test gets a fresh database in workerd's own D1, through the wrangler pinned in `worker/`
(`test/support/d1.ts`; `npm ci --prefix worker` first). No network and no Cloudflare account. CI runs it in the test job.
The concurrency guards (the push guard row, the chain heads, key creation and enrolment re-checked at commit, the mail
quota, two owners erasing each other) depend on D1's batch semantics: a batch is one transaction, and a failed
statement rolls the whole batch back. Both hold there. The first run on 9 November found one difference from
better-sqlite3: the rate and quota counter counted in one statement and read its total in a second, so sixty deliveries
at once all read the final total and every one was refused; it now counts and reads back in one statement
(`RETURNING`).

## Privacy and retention

- **Export:** `GET /v1/export` returns every table and the list of documents to fetch; no secret leaves, not even a
  key's or an enrolment's hash. Documents come one by one, so no response has to hold a large company's files at once.
- **Staged export** (for a large company, and for a browser download): `POST /v1/export/staged` builds the same export
  into the document store (D1 today, there is no R2 bucket yet) under `exports/<company>/<id>/`, one table's rows per
  part (2,000 rows a part), each part with its SHA-256 in a manifest. The answer is a link to the manifest, signed (HMAC with the session secret) for that part of that export
  of that company, valid 15 minutes, good once and needing no key; the manifest carries a signed link per part. A
  program sends the signature in the `x-purser-export-link` header to a URL that holds nothing secret (`manifest_link`,
  each part's `link`); a browser, which cannot add a header to a download, uses the query form (`manifest_url`, each
  part's `url`) of the same link. The first download spends the link (`export_links_used`,
  `cloud/migrations/0007_export_links.sql`), so a copy from a history or a log is refused (403, logged as access denied).
  `GET /v1/export/staged/{id}` gives fresh links. One export at a time per company (a second is refused with 409 while
  one is open, checked at commit), at most 512 MB (over it: 413, and nothing is kept), kept a day; then its parts are
  removed by the next request or the scheduled job and its status reads `expired`. Every staged export and every
  manifest download is in `GET /v1/security/events`. The build still runs inside the request that asks for it (one
  table in memory at a time); moving it to a queue is a later step. `joinStagedExport` (`cloud/src/restore.ts`) turns a
  staged export back into the one-object form a restore reads. Tests: `test/cloud-export-staging.test.ts`.
- **Erasure:** `POST /v1/users/{id}/erase` replaces the person's name and e-mail, removes their passkeys and revokes the
  keys they made. Since 30 November it also deletes, in the same write, the person's session rows and every e-mail alert
  target that is their own address, and its record counts both. A staged export still open holds the person's data as it was, so the erasure ends it in the same
  write (its links stop working, its parts leave the store, and the owners see `export.ended_by_erasure`); an export
  being built at that moment is not kept. Every part fetched through a signed link is recorded (`export.part_downloaded`). The books stay while the company uses Purser, then 30 days after it leaves, or seven years only if it asks for an archive.
- **A person's own copy and corrections** (21 Dec 2026, GDPR Arts. 15, 16 and 20): `GET /v1/me/data` gives the
  signed-in person their own data as a JSON download, from this company only; `POST /v1/me/name` corrects their own name;
  an owner corrects a person's name or e-mail with `POST /v1/users/{id}/profile`. None of them touches an erased person
  or a company under a legal hold. How a request is answered: [privacy/data-subject-requests.md](privacy/data-subject-requests.md).
  Tests: `test/cloud-subject-rights.test.ts`.
- **Closing:** `POST /v1/close` ends access at once and sets the purge day to the end of a 30-day grace period (30
  November, compliance review; it was seven full years after the year of the last record, on Purser's own authority).
  From then on the company's engine only drops the approval keys, looks up payouts already sent and is wiped
  (`cloud/src/engine/closedCompany.ts`): a payment signed before the close and still in its cancel window is not paid.
  The daily job (`scheduled`) removes a closed company's rows and documents after that day, leaving a tombstone.
- **Offboarding:** `POST /v1/offboarding` `{ confirm, export_id, archive_years? }` is the complete way out: a signed-in owner whose
  passkey was checked in the last five minutes (always, whatever the step-up setting; never a key), after downloading a
  staged export. It closes the company as above and, in the same write, replaces every person's name with a pseudonym
  and removes their e-mail, passkeys, linked sign-in accounts, sessions, invites and recovery requests, and the webhook,
  alert targets and chat hooks. The bookkeeping and its documents are kept unchanged until the purge day, so both hash
  chains still verify: 30 days, or, with `archive_years: 7` (the company's instruction, recorded with who and when), 31
  December of the seventh year after the last record. Recorded in the company's security events (`company.offboarded`) and the platform's security
  log. The rules: [privacy/retention.md](privacy/retention.md); what is stored where: [privacy/data-inventory.md](privacy/data-inventory.md).
  Tests: `test/cloud-offboarding.test.ts`.

## Going live: what Max does

Nothing here needs to be in git; every secret goes through `wrangler secret put`.

1. **The database, in the EU jurisdiction** (created on 10 December 2026; this is how to make it again). `--jurisdiction eu`
   is what /privacy, /trust and the data processing agreement promise; it can only be set when the database is made, and
   `--location` is a hint, not a guarantee:
   ```bash
   npx wrangler d1 create purser-cloud --jurisdiction eu
   ```
   The documents are in this same database. There is no R2 bucket today; one made later needs `--jurisdiction eu` too.
   Paste the D1 `database_id` into `cloud/wrangler.jsonc`, then apply the schema:
   ```bash
   npx wrangler d1 migrations apply purser-cloud --remote -c cloud/wrangler.jsonc
   ```
2. **Secrets** (each one typed at the prompt, never on the command line or in chat):
   ```bash
   npx wrangler secret put SESSION_SECRET -c cloud/wrangler.jsonc
   ```
   ```bash
   npx wrangler secret put ADMIN_KEYS -c cloud/wrangler.jsonc
   ```
   `SESSION_SECRET` is 48 or more random characters. `ADMIN_KEYS` holds the entry of each platform admin's own key (made with
   `npm run cloud:admin-key`; docs/runbook.md, "Platform admin keys"); each admin then registers a passkey for it there.
3. **An address:** a domain on Cloudflare (for example `cloud.<domain>`) as the Worker's route; set `RP_ID` and `ORIGIN`
   in `cloud/wrangler.jsonc` to it (passkeys are bound to it).
4. **E-mail** (live since 18 December 2026): Email Routing on the subdomain `in.purseragent.com` (its own MX and SPF;
   the apex's rules and catch-all are untouched, and a subdomain takes no catch-all), `MAIL_DOMAIN` set to it, and the
   queues `purser-cloud-inbox` and `purser-cloud-inbox-dlq`. Each company is reached at `<its-slug>@in.purseragent.com`
   once its own rule exists: made by the Worker when the company is made (Worker secret `MAIL_ROUTE_TOKEN`, a token that
   may edit only the zone's Email Routing rules), again with `POST /v1/admin/tenants/{id}/mail-route`, or by hand with
   `npm run cloud:mail-route -- <slug>`.
5. **Deploy** (on Max's word): `npm run cloud:pdfjs` (copies pdf.js into `cloud/public`, the Worker's static assets, so the console can draw an invoice; without it the console offers the download only), then `npx wrangler deploy -c cloud/wrangler.jsonc`.
   Since the engine was merged, `cloud/wrangler.jsonc` adds the `CompanyEngine` class and its migration `v1`, which cannot
   be rolled back once deployed: it goes out only after 15 November 2026, or earlier on Max's own word.

### Deploying purser-try

`purser-try` is the engine's deployment of its own, on test money (`cloud/wrangler.try.jsonc`): never the product's
`purser-cloud` and never its stores. It has no R2 bucket, so documents and the archive are kept in its D1 database.
From the repository root, after `npm ci` and `npm ci --prefix worker`, with wrangler logged in to the account:

1. **The database** (western Europe asked for: a hint, no guarantee), then paste its `database_id` into `cloud/wrangler.try.jsonc`:
   ```bash
   worker/node_modules/.bin/wrangler d1 create purser-try --location weur
   ```
   ```bash
   worker/node_modules/.bin/wrangler d1 migrations apply purser-try --remote -c cloud/wrangler.try.jsonc
   ```
2. **Secrets** (each typed at the prompt, never on the command line or in chat):
   ```bash
   worker/node_modules/.bin/wrangler secret put SESSION_SECRET -c cloud/wrangler.try.jsonc
   ```
   ```bash
   worker/node_modules/.bin/wrangler secret put ADMIN_KEYS -c cloud/wrangler.try.jsonc
   ```
   `ADMIN_KEYS` is the entry of your own admin key (docs/runbook.md, "Platform admin keys"). Once deployed, register your
   passkey for it on `/tools/admin-passkey` there: until then no platform action works, and a shared token never does.
   Later, for Claude in the engine: `KIT11_ANTHROPIC_API_KEY`, the demo's own capped key, set by Max by hand the same way.
   Optional, a plain var (not a secret): `ANTHROPIC_GATEWAY_URL`, the owner's Cloudflare AI Gateway in front of Claude,
   `https://gateway.ai.cloudflare.com/v1/<account id>/purser-anthropic/anthropic` (logging off, cache off). Set on a
   Worker (purser-cloud, purser-try, kit11), its Claude calls go there and Cloudflare relays them to Anthropic, the same
   request and key; unset or malformed, they go to `api.anthropic.com` (`src/lib/anthropicBase.ts`; what it changes for
   the post-quantum TLS rows: [post-quantum.md](security/post-quantum.md#the-claude-calls-through-cloudflare-ai-gateway-21-december-2026)).
   Optional, off unless configured (21 Dec 2026, [AI availability and fallback](security/ai-availability.md)): when
   Claude at Anthropic is down, slow or rate-limited, the same Claude models through Amazon Bedrock, with the plain vars
   `AI_BEDROCK_REGION` and `AI_BEDROCK_MODELS` (JSON: Purser's model id to the Bedrock id) and the secret
   `AWS_BEARER_TOKEN_BEDROCK` (all three, or the hop stays off); and for Ask Purser's chat only, a Workers AI model,
   labelled "Fallback model", with the binding `"ai": { "binding": "AI" }` and the plain var
   `AI_FALLBACK_WORKERS_AI_MODEL`. With every hop down, an invoice is read by the parser and held for a person ("AI
   unavailable, held for review"); `GET /v1/health` says which hop answers (`ai`).
3. **Deploy:** `npm run cloud:pdfjs`, a dry run, then the deploy:
   ```bash
   worker/node_modules/.bin/wrangler deploy --dry-run --outdir /tmp/purser-try -c cloud/wrangler.try.jsonc
   ```
   ```bash
   worker/node_modules/.bin/wrangler deploy -c cloud/wrangler.try.jsonc
   ```
4. **Look:** `/v1/health` says `"ok": true`, `/try/full` reads a sample invoice, and `/v1/try/ops` shows its totals with your
   passkey. The smoke script makes a company as the platform does, which takes an admin's passkey, so it runs against a
   local Worker (docs/runbook.md, "Platform admin keys", step 6): the cloud alone, then the engine's chain, then a burst
   with polling:
   ```bash
   npm run cloud:smoke -- http://localhost:8787 --plain
   ```
   ```bash
   npm run cloud:smoke -- http://localhost:8787
   ```
   ```bash
   npm run cloud:smoke -- http://localhost:8787 --parallel 10 --poll 1000
   ```
   What they printed goes into a run record in docs/runs, dated the day it ran (none yet).

### Cloudflare Turnstile before a start (19 Nov, off by default)

`POST /v1/try/start` can ask Cloudflare Turnstile whether a person pressed Start (`cloud/src/try/turnstile.ts`,
`test/try-turnstile.test.ts`). The start sends the widget's token as `turnstile`; the Worker asks Cloudflare's
siteverify (`https://challenges.cloudflare.com/turnstile/v0/siteverify`) with the secret key, the token and the
visitor's address, before any company or Durable Object exists. It sits beside the proof of work (`bot_check`) and is
switched separately. It fails closed: switch on and no secret, starts are paused (503 `paused`); no token, or one
Cloudflare refuses (wrong, older than 300 seconds, or used before), 403 `{ code: "turnstile" }`; siteverify that cannot
be reached or answers anything but `success: true`, 503 `paused`. Nothing about the visitor is stored.

**Not done yet: the widget on the page.** The /try page does not render the Turnstile widget yet, so it sends no token.
Until it does (the widget script from `challenges.cloudflare.com`, allowed in the page's `script-src` and `frame-src`,
rendered with the site key and `data-action="try_start"`, its token sent as `turnstile`), switching `turnstile` on refuses
every start from the page. Only a client that sends the token itself gets through.

How the owner turns it on, once the widget is on the page:

1. **In the Cloudflare dashboard:** Turnstile, Add widget. Name it `purser-try`, add the hostname the demo is served from
   (for example `purser-try.max-31b.workers.dev`), widget mode Managed, no pre-clearance. Cloudflare shows a **site
   key** (public: it goes in the page) and a **secret key** (never in a file, a chat or a commit).
2. **The secret, into the Worker** (typed at the prompt):
   ```bash
   worker/node_modules/.bin/wrangler secret put TURNSTILE_SECRET -c cloud/wrangler.try.jsonc
   ```
3. **The switch**, on `/v1/try/ops` with your passkey, as one line: `{ "op": "set", "key": "turnstile", "value": "on" }`.
   `{ "op": "set", "key": "turnstile", "value": "off" }` turns it off again; the secret can stay.
4. **Check:** a start from the page works, and `curl -X POST <origin>/v1/try/start -H "Origin: <origin>" -d '{}'`
   answers 403 `turnstile`.

## Signed out on an anomaly

A person whose own live session fails five passkey checks within fifteen minutes (a step-up or an approval whose
assertion does not verify) is signed out of every session at once, and every owner is told (`security.sessions_ended`,
P08-033). A failure without that person's session, such as a sign-in tried in their name, never counts, so no one can
sign another person out by failing. `cloud/src/securityAudit.ts` `autoRevoke`; `test/cloud-auto-revoke.test.ts`.

## Limits on what comes in

- **Inbound mail:** anyone on the internet can mail `<slug>@<domain>`, so each company's address takes at most 500
  messages and 500 MB a day (UTC), 25 MB a message; past that, mail is refused until the next day.
- **Files kept:** 2 GiB and 20,000 files a company (mail stops when it and the uploads together reach that; an upload is
  never refused for the company's own mail); a company of the demo or a trial 40 MB and 200 files. And a ceiling for every company together, uploads and mail, 5 GiB by default (the var
  `STORAGE_PLATFORM_MB`; the demo's companies a fifth of it): without a bucket the files stand in the one D1 database that
  also holds the sign-ins, the approvals and the books, and such a database has a fixed largest size. At the ceiling an
  upload answers 503 and keeps nothing, mail is refused for later (the company's owners hear that, once a day), and everything else in Purser Cloud goes on. A runner's
  push waits while its new documents do not fit; its health report and account binding still go. From four fifths the
  platform's operator hears it, once a day (`cloud/src/storageQuota.ts`, `test/denial-of-wallet.test.ts`).
- **A push:** at most 50 MB, 200 documents of 16 MB, 5,000 entries and 20,000 audit rows; the same id twice, an entry
  with the same line twice, a date that is not a real day and amounts above 10^13 cents are refused (4xx, never 500).
  Documents are stored only after every check passed; a refused push leaves no bytes behind.
- **A list:** no GET answers more than 200 items, whatever `limit` is asked; the security events are the newest 200
  (`more: true` when older ones were left out). Two answers are whole by design: the runner's `GET /v1/sync/state` (every
  document's SHA-256) and `GET /v1/export` (everything; a large company uses the staged export).
  `test/cloud-list-caps.test.ts` fills every table past the cap and asks every GET route.
- **A pilot's invoices:** a sandbox or pilot company takes in at most its monthly quota (100 by default) through every
  way in of its own together (mail, upload, manual form, its own AI); the practice invoices Purser generates have a
  quota of their own (200 a month). See below.

## Sandbox mode: the pilot sandbox

(10 Dec 2026; `cloud/src/pilot.ts`, migration `0022_pilot_sandbox.sql`; the pilot's own page: [pilot/sandbox.md](pilot/sandbox.md).)
A **sandbox company** runs Purser on test money with realistic generated invoices, so a pilot can try everything before
any real invoice goes in. A **pilot company** is a sandbox company with the pilot's fair-use quota and test-money caps.

- **Set at creation, never left.** The platform sets it when it makes the company (`POST /v1/admin/tenants` with `sandbox` or `pilot`; later
  `POST /v1/admin/tenants/{id}/pilot` changes its quota and caps only, and turns no existing company into a sandbox: 409), in `company_modes`, one row per company, every query by its tenant id. No company
  route writes it; `sandbox: false` on a sandbox company is refused. Moving to real money is a new company.
- **Seen everywhere.** `GET /v1/me` says `sandbox: { on, pilot }`; the console shows a SANDBOX banner on every page;
  every generated PDF carries a SANDBOX · TEST MONEY watermark.
- **Test IBANs only.** A typed IBAN (the manual form, `submit_invoice`, the generator) that is not one of the published
  test IBANs (`src/config/testIbans.ts`, the /try demo's list and the IBAN registry's examples; `GET /v1/sandbox`
  lists them) is refused with 400 `sandbox_real_iban` before anything is filed. An uploaded or mailed invoice whose IBAN
  is not one is filed and **blocked** by the engine (finding `sandbox_real_iban`, never payable), and is never added as
  a supplier.
- **No live account or key.** These answer 403 `sandbox_live_refused` before they run: `POST /v1/airwallex/account`,
  `POST /v1/airwallex/onboarding-link`, `POST /v1/airwallex/account/refresh`, `GET /v1/airwallex/binding`,
  `POST /v1/connect/{provider}/start`, `POST /v1/connect/{provider}/finish`, `GET /v1/connect/{provider}/token`,
  `POST /v1/connect/xero/bills` and `POST /v1/sync` (a runner's push could carry payments on its own live rails).
  The shared Airwallex sandbox account's own views are refused too (`GET /v1/airwallex-live/{view}`, and `/mcp/airwallex`
  with any token of a sandbox company): they show every pilot's test payments.
- **Test money only, also on the production deployment.** A sandbox company is an ordinary company (`t_…`), so
  `DEPLOYMENT=production` lets it in: that switch refuses the demo company, its public key and /try's companies, not
  sandboxes. What confines it is that its payments only ever run on the cloud's engine, which is test money by design
  (`ENGINE_MODE` must be `test_money`; the stand-in bank, or the shared Airwallex sandbox through kit11's `AwxGateway`
  service binding, which holds the sandbox key: Purser Cloud never holds one), and that every way to a live rail is
  refused above. An ordinary company on the same deployment is not changed in any way.
- **The pilot's test-money caps.** The shared Airwallex sandbox holds one large test balance for every pilot, so each
  pilot company has its own caps on money out to a supplier: EUR 5,000 a payment, EUR 20,000 a UTC day, EUR 100,000 a
  UTC month and EUR 250,000 in all (its *balance*), set per company by the platform owner only. They are checked when a
  payment is filed (`POST /v1/engine/invoices/{id}/pay`, the batch, MCP's `propose_invoice_payment`: 409 `pilot_cap`
  with the reason, nothing filed) and again, in the same statement that records the amount, immediately before any create
  at the sandbox (`cloud/src/engine/awxGuard.ts`: over a cap, nothing is sent, and the payment fails with the reason).
  What moves is recorded per request id in `awx_act_spend`, the table the deployment's own daily caps use; EUR, USD and
  GBP count together, as there. The deployment's caps (`awx_act_company_cents_day`, `awx_act_global_cents_day`) still
  apply on top: whichever is lower holds (their ceilings, since 10 Dec: EUR 20,000 a company and EUR 200,000 across all
  companies a UTC day). The product's deployment (`cloud/wrangler.jsonc`) runs the engine with `ENGINE_MODE=test_money` and
  binds `AWX_GATEWAY` (kit11's `AwxGateway`, as purser-try does); nothing reaches the sandbox until the platform owner
  sets `awx_act` and the caps in the database's `try_switches` (`wrangler d1 execute`; there is no /try admin route on
  production) and kit11 has `AWX_GATEWAY_WRITE=on`. The engine also needs the secret `PURSER_CLOUD_CHECKPOINT_KEY`, or it
  refuses payments (fail closed). `GET /v1/sandbox` shows the caps, what moved and the balance left.
- **Fair use.** Every invoice of its own that a company takes in counts against its monthly quota (default 100 for a
  pilot), whatever way it came: mail, upload, the manual form or the company's own AI. Since 21 December 2026 the
  practice invoices Purser generates count apart (`practice` in `GET /v1/usage`, 200 a month) and never use it up. It is counted before the document is
  filed and given back when the inbox refuses it or it is the same file again; the 101st is refused with 429
  `invoice_quota`, and nothing is filed (an own e-mail past the quota is marked refused with the reason).
  Mail counts only when it is shown to be the company's own (since 24 December 2026, `cloud/src/edge/newSenders.ts`): it
  passed the sender checks and comes from a member's address, from the company's own domain, or from one whose earlier e-mail brought an invoice the
  company has paid. Any other sender's invoice, a new supplier's first one too, is filed and shown and not counted. It
  has the UTC day's places instead, in four parts that never take each other's: 50 invoices from strangers; 50 that came
  through the company's own mailbox (it forwards, and SPF shows it) or from a supplier on file at its account on file; 50 of
  strangers' e-mails that waited and whose sender passed the checks; and 30 of those whose sender did not. So at worst 180
  invoices a day are read that count against nothing. One sender has 20 a day in a part: one mailbox at a free mail
  service, one owner's domain elsewhere. Of e-mail that waited, a sender whose e-mail is the oldest in its part can have
  that one (20 invoices at most) and 20 more. The places are taken before an e-mail is read, as many as it can file, so
  many at once cannot pass the bound.
- **E-mail that waits.** Past the day's places an e-mail is not refused: it waits in the inbox and the daily job files it
  on a later day. In each part the oldest goes first, whatever its size, then the first e-mail of every sender before the
  second of any, small ones (3 invoices or fewer) before large ones, and a sender with few e-mails waiting before one with
  a pile. So a supplier's first invoice that passed the checks is filed at the next daily job, unless 30 invoices or more
  wait before it from other senders that passed them and have no larger pile. One stranger with one mailbox or one domain
  cannot do that; one with ten or more that each send an e-mail or two can, for as long as those last. E-mail that did not
  pass the checks never stands before one that did, and can itself wait long behind more of the same, since any name can be
  typed there. The daily job takes 200 waiting e-mails in all, shared between the companies whose e-mail can be filed
  then (a pilot that stands still takes no share; what one does not need goes to the others), and ten for each at least.
  So with many companies waiting, a company's share can be smaller than its places: it then goes to e-mail from known
  senders and from senders that passed the checks, by turns, and what did not pass is filed only where the share has
  room left. The pilot pages and Settings say how many wait and from whom (`mail_waiting_new_senders` and
  `mail_waiting_from` in `GET /v1/usage`; the pages name ten senders of each kind), and what to do for one that cannot
  wait: upload it, or forward the e-mail from one's own address. A supplier's first e-mail counts as a stranger's until
  an invoice of it, or one the company uploaded that prints that address, is on file.
- **The pilot's limits and e-mail.** Once a pilot's 100 invoices are used or its 30 days are over, a new sender's e-mail, and any that
  was told it waits, stays in the inbox and is filed when Purser extends the pilot. The company's own mail is then refused,
  as at the month's quota, and counted: `mail_refused_at_quota`, which the pages say. The month's quota alone never
  holds a new sender's e-mail, since it does not count against it.
- **The meter.** `GET /v1/usage` gives the numbers for the meter: used, quota, remaining, percent, per way in, and which of the 25, 50,
  75 and 100 percent milestones are reached. An ordinary company has no quota and is not counted.
- **Generated invoices.** `POST /v1/sandbox/generate` files a scenario pack (`mixed`, `fraud_week`, `month_end`) into
  the company's inbox. The generator (`src/sandbox/generator.ts`) is deterministic from a seed, needs no network and no
  model, and makes fictitious suppliers of six kinds (SaaS, freight, cleaning, hardware, consultants, utilities) in
  Dutch, German, French and English layouts, with the VAT cases a Dutch company meets (21%, 9%, 0% international
  transport, reverse-charged services, intra-EU goods, outside the EU), credit notes, several lines, GBP and USD, and
  fraud mixed in: a changed IBAN, a lookalike supplier, a duplicate under a new number, an inflated total and an
  "urgent, pay today" e-mail from a spoofed sender. The engine renders each one (`src/engine/sandboxDocs.ts`: the PDF
  with its watermark, and the e-mail with the PDF attached) and files it through the same inbox as any upload or mail,
  so the same checks decide: the fraud is held (blocked or needs review, never payable). The two suppliers every
  engine has on file are payable at once; the others arrive as new suppliers, which a person checks and the CFO signs
  for, as always.
- **Manual submit.** The console's Sandbox page (the banner's link, `#/sandbox`) has a form for an invoice typed in
  (supplier, lines and amounts, an IBAN chosen from the test list), which `POST /v1/sandbox/invoices` takes, and an
  upload for one's own PDF (`POST /v1/engine/documents`, as on Invoices). What is typed is untrusted data: parsed
  strictly with zod (`cloud/src/sandboxSubmit.ts`: every field bounded, one line, no control or bidi characters), its
  IBAN a test IBAN only, then rendered by the engine into the same watermarked PDF as a generated one and filed through
  the same inbox, so the same checks decide. Both count against the quota (`manual`, `upload`).
- **The company's own AI.** An owner makes a submit-only connector token (`POST /v1/claude/connectors { submit: true }`,
  a sandbox company only). With it, ChatGPT, Claude or any MCP client submits test invoices: `submit_invoice` at
  `/mcp`, or `POST /v1/ai/invoices` as an OpenAPI action (`GET /v1/ai/openapi.json`). It is the same function either way
  (`cloud/src/claude/submit.ts`): the company's own token only (the tenant is the token's), 20 submissions a minute,
  parsed as untrusted data with the manual form's schema, test IBANs only, counted against the quota (`ai`), filed
  through the same inbox and checks. The token's only other tool is `get_invoice` (how an invoice stands, and why); it
  has no tool or route that proposes, approves or pays, reads nothing else, and is revoked like any connector token.
  How to connect each client: [mcp.md](mcp.md#a-sandbox-companys-own-ai-submit_invoice).
- **Reset.** `POST /v1/sandbox/reset` (an owner, signed in, a fresh passkey assertion) is never a wipe (money-path
  review, 10 Dec). It is refused with 409 `sandbox_busy` while any payout is submitting or not settled, a payment waits
  for the CFO or is approved and not paid, a payment is inside its cancel window, or a payout at the Airwallex sandbox
  is not reconciled. Otherwise the engine archives the invoices not yet paid (rejected, each audited, then one
  `sandbox.reset` row; `src/engine/host.ts sandboxReset`) and queued mail is set aside. Nothing is deleted:
  `company_key` and every payout with its request id (the same bill gives the same request id), every document's hash
  (the same PDF again is a duplicate), the approval keys with their endorsements, cooling-off, revocations, the
  post-quantum requirement and the key log, the audit chain, the object history, the idempotency keys and the anchors.
  The quota's count and the pilot's test money moved are kept too.
- **The pilot programme (12 Dec 2026; `cloud/src/pilotProgram.ts`, `cloud/src/pilotReads.ts`, migration
  `0028_pilot_program.sql`).** A signed-in owner or CFO of a pilot company starts it (`POST /v1/pilot/program/start`):
  100 invoices from the generator (a mixed week and a month end, with a fraud week's cases mixed in) are scheduled
  across 30 days, deterministic from the company's id. The Worker's scheduled job (`runPilotDrip`) releases each one
  when it is due into the normal intake path: counted against the quota, rendered to its watermarked PDF, filed through
  the engine's inbox and checked like any invoice; each is claimed first (compare and set), so two runs never release
  the same one. The pace is real time (30 days), 10x (3 days) or now; a change of pace never moves the clock back.
  **Claude's allowance:** Claude reads 100 of a pilot company's invoices, generated or its own; each read is claimed
  before Claude is asked, in one statement that also checks the count, and given back when Claude was not asked. After
  100, the parser and Purser's checks read the rest (`claude.capped`, reason `pilot_allowance`), and the drip stops; the
  agents still propose payments for the invoices Claude read, until a document is refused for the used allowance. A
  pilot's Claude runs under its own pool and caps, so it is on wherever the deployment has `ENGINE_CLAUDE=on` and the
  key; the platform's switch `claude` set to `off` still stops it. **Time saved** is invoices handled times a manual
  baseline (12 minutes an invoice by default), minus Purser's own measured time; the baseline is an assumption the
  owner or CFO sets, labelled as one, never presented as measured. The console's Pilot programme page (`#/pilot`,
  `cloud/src/consolePilot.ts`) shows the reads, the drip, the pace, time saved, the cases stopped and the path each
  invoice took. Nothing in the programme approves or pays: above the limit every payment waits for the CFO's passkey
  over its exact terms.
- **The pilot for a real company's records (12 Dec 2026; `cloud/src/pilotFigures.ts`, migration
  `0032_pilot_logic.sql`).** Every pilot figure is defined once and read by Shadow mode, the pilot programme and the
  exit report alike: *held for review* (Purser's checks held the invoice for a person), *stopped as fraud or duplicate*
  (of those, one with a fraud or duplicate finding, not paid), *new supplier* and *other checks*. A payment that
  failed or came back is in none of these: it is counted on its own (`cloud/src/paymentLog.ts`), and so are credit
  notes, which are no invoices. A real bank account in a pilot is held by the pilot's own rule, and is not fraud. The company's own
  invoices and the practice ones (the programme's releases and the sandbox tools' generated invoices,
  `sandbox_generated`) are counted apart on every page, with the time measured and saved per group. Each fraud case the
  programme sent is followed to where it stands now (stopped, held by another check, not filed again, a copy whose
  original never came in, passed the checks, paid), so the report never implies a miss that did not happen and names
  one that did; cases not released yet are said as such. The period reads the same everywhere: the start, the calendar
  day of the pilot as of the server's clock, and the practice schedule's own day at its pace. Shadow mode counts
  agreement only where a person decided; the company says what it did in its own process per invoice or imports its
  payments file (`shadow_marks`). The pilot page's steps: bring your suppliers (`supplier_list`, never a full IBAN; on
  the list is not on file), send invoices, Purser checks, the CFO signs one payment with the passkey (a link to an
  invoice waiting for the CFO; nothing approves on the pilot page), the report. A pilot company's menu shows Overview,
  Pilot programme, Invoices, Suppliers, Approvals register, Pilot report and Settings; the other pages stay in the
  menu's search. Shadow mode left every menu on 13 Dec 2026 (its page, `#/shadow`, opens from Settings and from the
  pilot programme's third step).

## Before real customer data

What the code does not do yet, and must be in place before a company's real data goes in:

1. **WAF rules at Cloudflare** tuned to the Worker's own routes. The domain has one WAF rule and one rate limiting rule since 15 December ([domain.md](security/domain.md#purseragentcom-cloudflare-settings-15-december-2026)). (Since 5 December Cloudflare's rate limiting binding counts every request per address before the Worker reads anything, `EDGE_LIMIT`; under it the per-route and per-key limits kept in D1.)
2. **Monitoring and alerts** on 4xx/5xx rates, failed sign-ins and the scheduled job.
3. **R2 lifecycle rules** for anything orphaned. (D1, R2 and Durable Objects encryption at rest: Cloudflare's statements recorded on 5 December, `docs/evidence/at-rest-platform-2026-12-05.json`; always on, no setting.)
4. **Sync keys bound to the runner** (Cloudflare mTLS or an IP allow-list) and short expiries for them.
5. **An independent security review** of this code after these fixes, and a red-team run against a deployed staging copy.

## Not done yet

> [!WARNING]
> **Not ready for real money.** Purser Cloud runs for pilots, on test money; what is missing before real money is in
> [go-live.md](go-live.md).

- No real money: Purser Cloud runs at app.purseragent.com for pilots, on test money, with no real-money rail. Its hands-on demo runs at purser-try.max-31b.workers.dev/try: test companies, test money on a simulated bank. No customer uses it yet.
  The automated tests run through the Worker's own handler over SQLite and a folder (`test/cloud-*.test.ts`) and on
  local D1 (`npm run test:d1`); none runs against a deployed copy.
- The ERP connectors (`src/erp`, [erp.md](erp.md)) run on the company's runner, not in the cloud; the cloud only shows
  where the accounting link stands (`GET /v1/integrations`). Billing, SSO and per-row encryption of the bookkeeping beyond D1's and R2's
  are not built.
- Reports per company are read in one piece; very large companies would need streaming.

## Monitoring, logs and alert webhooks

- **Uptime:** point a monitor at `GET /v1/health`. It answers 503 when D1 or R2 does not answer.
- **Logs:** one JSON object per line (`ts`, `level`, `event`, fields), a `request` line per request with the route's
  pattern, status and time. `cloud/src/log.ts` cleans every field: anything named like a secret becomes
  `[redacted]`, account numbers keep their last four characters, Purser keys, session tokens, `whsec_` secrets and
  Bearer values in text are cut, e-mail addresses keep their domain only. `test/cloud-golive.test.ts` runs a whole API
  session and scans the log for keys, tokens, invite secrets, account numbers and e-mail addresses.
- **Alert webhook:** an owner sets one URL (`POST /v1/webhook`). Each alert the runner raises or clears (via
  `POST /v1/health/report`) is POSTed as `{ id, type: "alert.raised" | "alert.cleared", created_at, alert: { code,
  severity } }` with the header `x-purser-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">` under the
  secret shown once. Check the signature and that `t` is recent. Three attempts per event (a 2xx ends it), at most 30
  events an hour per company, and after 20 failed events in a row the webhook is turned off (`disabled_at`); set it
  again to turn it back on. The secret is stored to sign with; it is never shown again or exported.

## Approval alerts

When a runner's push files an invoice for the CFO's Face ID (the `approval.needed` event), Purser tells the people the
company chose in Connections, Alerts (`cloud/src/alerts.ts`). Every channel sits behind one notifier interface:

| Channel | How | Status |
|---|---|---|
| E-mail | A provider adapter: Cloudflare's Email Sending (the binding `ALERT_EMAIL`, no key), or Resend's API when `RESEND_API_KEY` and `ALERT_EMAIL_FROM` are set ([below](#purser-clouds-own-e-mail)) | Built and tested with a stand-in; not yet sent live |
| Slack, Teams | Their incoming webhooks, in the Block Kit and Adaptive Card formats of `cloud/src/connections.ts` | Built and tested with a stand-in; not yet sent live |
| ntfy | A topic's https URL (ntfy.sh or the company's own server): the alert as plain text, an ASCII title, high priority and the link to Purser Cloud as its click; no action button (X-591-050, migration 0027) | Built and tested with a stand-in; not yet sent live |
| Signed webhook | The company's webhook (below): the event exactly as before, ids and amounts only, no payee's name | Tested with a stand-in, as before |
| WhatsApp | Twilio's Messages API (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM`). The API takes a number (`POST /v1/alerts/targets`); the form in Connections, Alerts does not offer it yet | Built and tested with a stand-in; not yet sent live |

- **What an alert says:** the amount, the payee, why it waits, the due day and a link to the invoice's page in Purser
  Cloud (`/#/invoices/<id>`). Every alert says `[TEST MONEY]` until `ALERTS_LIVE_MONEY` is `on`.
- **What it never carries:** anything that approves. No token, code, reply word or signed link: the link opens the
  console, which asks for the passkey to sign in, and approving takes the CFO's passkey (Face ID) there.
  `test/cloud-alerts.test.ts` scans every channel's message for keys, session and step-up tokens, webhook secrets and
  reply words, and checks that the only links are the console's pages.
- **Idempotent:** one delivery row per event and target (`alert_deliveries`, its id the hash of both): a replayed push or
  a second dispatch sends nothing again. For an e-mail the row's id is also the key it is sent once under.
- **Retries:** up to three attempts when the failure may pass (no answer, 429, 5xx), none when it will not (a 4xx). An
  e-mail through Cloudflare that got no answer is not tried again: it may have gone.
- **Rate limit:** at most 30 deliveries an hour per company; past it a delivery is recorded as `capped`.
- **Audit:** every delivery is recorded in the company's security events (`alert.delivery`: channel, masked target,
  status, attempts, the provider's message id), and so are targets added and removed. `GET /v1/alerts` shows the
  latest deliveries.
- **Masked:** a phone number shows as `+31*******78`, an address as `c***@example.com`, a Slack or Teams webhook as its
  host, an ntfy topic as its host (the topic name is its only lock on ntfy.sh). The whole value is kept only to send to: never returned by the API, never logged, never exported.
- **Who sets them:** a signed-in owner (with a fresh passkey check when the company asks again before sensitive
  changes, below). A key cannot.

## Purser Cloud's own e-mail

Alerts, the notices to a company's owners and CFO, the end of a pilot and the monthly report go out through one door,
`cloud/src/mailOut.ts`, from the Worker and from each company's engine object:

- **Through Cloudflare's Email Sending**, with the `send_email` binding `ALERT_EMAIL` (`cloud/wrangler.jsonc`), no key, and
  one sender: `ALERT_EMAIL_SENDER` (a var, `notices@purseragent.com`), the only one the binding allows. With
  `RESEND_API_KEY` and `ALERT_EMAIL_FROM` both set, Resend goes first. The hands-on demo has neither: it mails nobody.
  `GET /v1/health` says `mail: { ok }`.
- **What may be in it** is the same for both: subject and text pass `dlpJson` (an account leaves as its last four), the
  subject is one line, the address one plain address. A notice carries no link and has no page beside its text.
- **Answers.** A mail that asks for one (a change in who handles a company's data, a notice of a data breach) carries `Reply-To:
  privacy@purseragent.com`, the address the data processing agreement names for writing. No other mail promises that an
  answer is read.
- **Sent means taken.** Cloudflare's code decides: busy (`E_RATE_LIMIT_EXCEEDED`, `E_INTERNAL_SERVER_ERROR`) is tried
  again within seconds, every other code is final for that try. Only the code is logged. A mail that bounces later is not
  known here; the address is then refused the next time (`E_RECIPIENT_SUPPRESSED`), which counts as not sent. That needs
  Cloudflare's setting "Drop suppressed recipients" off, as it is by default.
- **Not twice.** Cloudflare keeps no idempotency key, so Purser keeps a mark per notice and address for 31 days. A mail
  whose answer was lost counts as not sent and is not tried again that day, for every mail: late is better than twice.
  Two are asked for again by a daily job until they went, an announced change and the end of a pilot: those go once more
  the next day, where twice is better than never. A CFO who has an address and whose mail was refused, lost or over a
  limit was not told, so nothing that waits for them starts (503 `cfo_not_told`).
- **Limits a day (UTC)**, on top of the hourly ones above. Notices: 40 to one address for one company, 200 for one
  company, 1,000 in all; the same again, counted apart, for what starts by itself unless somebody stops it (a rule made
  less strict, a new approval key, the CFO's removal, a recovery) and for a data breach. Alerts: 200 to one address for one company, 300 to one address for all companies together, 600
  for one company, 3,000 in all. The three are counted apart, so a flood of one never silences another. One over a limit
  is not sent, and logged as `email_limit`; an alert is recorded as `capped`.
- **A service that does not answer** is waited for 8 seconds a mail. After two in a row the next are not handed over for a
  minute, and count as not sent, so no job, payment or engine waits long for it.
- **Words of others.** The company's name in a mail to an address an owner typed, and what somebody typed in a notice, are
  put on one line and any link in them is taken out.
- **After a time without e-mail** nothing old goes out in one go. A notice or a payment from before is not mailed
  afterwards. Announced changes still waiting go one a day for each company, the oldest first; the end of a pilot that
  nobody could be told of goes once, with its new days in it; Sentinel Guard tries again only what is less than a day old.

## Step-up for sensitive settings

**Off by default** (13 Nov): signing in is already a passkey, so the sign-in itself is the strong factor. An owner
switches it on in Settings, Security ("Ask again before sensitive changes", `POST /v1/security/settings`); switching it
on or off always needs a fresh passkey check, from a signed-in owner, never a key, and each switch is a security event.

A console session is a bearer token that lives in the browser tab (15 or 30 minutes idle by role, 8 hours at most). With the setting on, on sensitive settings a session must also
show a fresh passkey check (`cloud/src/stepUp.ts`): it was signed in with the passkey less than five minutes ago, or it
carries a step-up token (`x-purser-step-up`) from the person's own passkey, made less than five minutes ago with
`POST /v1/auth/step-up`. The step-up token is bound to the session it was made for: next to another session, or after
sign-out, it is refused. Without it the answer is 403 with code `step_up_required`, and the console asks for Face ID
once and sends the request again.

- **Sensitive settings:** alert targets, the signed webhook, Claude connector tokens and OAuth connections, API keys, team
  members and their passkeys and erasure, the staged export and closing the company. The OpenAPI document marks each
  with `x-purser-step-up`.
- **Keys:** a key is not a person and has no passkey. An admin key keeps its routes (it is scoped, expiring, revocable and
  logged), except alert targets, which only a signed-in owner sets.
- **Spending limits** are not set in Purser Cloud: they live in the CFO's policy on the runner, which only the CFO's
  passkey changes.
- **Every route states its auth requirement:** `test/cloud-route-auth.test.ts` fails when a route names none, when a
  route is public without being on its reviewed list, when a route that needs a key or session answers anything but 401
  without one, or when a write to alert targets, the webhook, connector tokens, keys or team members is not a step-up
  route. `test/cloud-step-up.test.ts` tests the step-up itself, and the zero-trust matrix's `stolen-session-settings`
  attack tries a stolen owner session on these settings.

## A second key for high-risk payments

Optional, off by default (13 Nov, `src/policy/secondKey.ts`). The CFO's rule "High-risk payments need Face ID and a
security key" has four triggers, each off until set: an amount at or above X (`approval.second_key_eur`), a payee first
paid less than 30 days ago or never (`approval.second_key_new_payee`), bank details changed since the payee's last
payment (`approval.second_key_bank_changed`), and a country no earlier payment went to (`approval.second_key_new_country`).
Setting them is a policy change the CFO approves with Face ID (`POST /v1/engine/policy/second-key` in Purser Cloud; on the
runner like any policy key). Switching a trigger off loosens the policy.

When a payment matches, it is approved only when the same person has signed its exact terms hash with two different
WebAuthn credentials: their platform passkey (Face ID or Touch ID) and a security key registered as cross-platform (USB or
NFC, such as a YubiKey; Settings, Security, "Add a security key"). Both sign the same challenge, derived from the terms
hash as every approval does. With either alone the payment keeps waiting, and the approval page says why ("High-risk:
bank details changed. Touch your security key."). The same key twice, a signature over other terms, and a security key
on its own are refused. A security key never approves a payment that is not high-risk.

- **Where:** registering a security key and signing with it are in Purser Cloud's console (the engine). On a runner the
  triggers are CFO policy keys like any other; its phone page shows a high-risk payment as "1 of 2 keys" and it waits.
- **What the browser says:** that a key is cross-platform is what the browser reports (`authenticatorAttachment`); with
  attestation "none", as for passkeys, it is not an attested statement of the key's make.
- **Tested** in `test/second-key.test.ts` and `test/cloud-second-key.test.ts` with software authenticators, and in the
  console check with Chromium's virtual authenticators (one internal, one USB). No physical YubiKey was tested live.

## Cloudflare's platform (`cloud/src/edge`)

Three parts of Cloudflare's platform beyond D1 and the engine's Durable Objects, each in its own file and each off by
configuration. Tested with fakes (`test/cloud-edge.test.ts`) and in local workerd with `cloud/wrangler.jsonc`
(`test/cloud-edge-workerd.test.ts`, in `npm run test:d1`); none has run on a deployed Worker yet. Limits on who may
start or call what (the hands-on companies' pools, per-address and per-company limits) are not here: they are the
hands-on lane's.

| What | Cloudflare feature | Binding or setting | Off |
|---|---|---|---|
| The nightly autopilot: on the Cron Trigger's first firing each UTC day (today `17 3 * * *`; an hourly trigger changes nothing), every open company that wrote to its engine has its engine synced (payments followed, booked, archived, read model fed) and a digest written: invoices by status, the overdue ones, those due within a week, payments waiting for an approval, whether both hash chains verify. `GET /v1/autopilot`. It never makes or uses an approval. A hands-on company (`t_try_`) is never in it. | [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) | the existing `triggers.crons`, tables `engine_companies` and `autopilot_runs` (`cloud/migrations/0002_edge.sql`) | var `AUTOPILOT=off` |
| Inbound invoices by e-mail into the engine: the Worker's email handler stores the message as before and puts `{ tenant_id, mail_id }` on a queue; the queue's consumer files the stored e-mail through the engine's own inbox (each PDF attached is filed, read and checked) and marks the `inbound_mail` row done or refused, with a note. The sender's delivery never waits on the engine. Retried later each time (30 s, 60 s, ...), 5 attempts, then marked refused with the reason (the dead-letter state a person sees); what the inbox itself refuses is marked at once. The daily job puts e-mail still waiting after an hour on the queue again. | [Queues](https://developers.cloudflare.com/queues/) | `INBOX_QUEUE` (producer and consumer), dead-letter queue `<name>-inbox-dlq`: in `cloud/wrangler.jsonc` as a comment, to put in once the queues exist | leave the block out (mail then waits for the company's runner, as before) |
| The cloud's daily counters, counted after each answer is sent (`ctx.waitUntil`), read by the public `GET /v1/stats`: requests, refused, rate_limited, errors, uploads (a duplicate is not one), payments_filed, approvals, engine_refusals. No D1 write per request: an isolate keeps its counts in memory and writes them in one batch at most every 10 seconds, at once for an upload, a payment, an approval or an engine refusal. | Workers `waitUntil` and D1 | table `daily_counts` | var `STATS=off` |

- **The autopilot runs once per company per day.** The day's row is claimed before the run, so a Cron Trigger that
  fires twice runs it once. A run that failed, or never finished (30 minutes), is taken again by a later firing that
  day: with an hourly trigger the next hour, with a daily one not before the next day (that day then has no digest,
  and its row says why). One company's engine gets 60 seconds; a firing starts no company after 10 minutes
  (Cloudflare stops a Cron run at 15) and takes at most 100, those whose last finished run is oldest first. A run's
  error is stored in the engine's words with account numbers cut (`cloud/src/log.ts` redact). Runs are kept 90 days;
  a purged company's runs go with it, whether the autopilot is on or not.
- **Never twice, by e-mail:** only a row still `queued` is filed and it is marked once; a message that comes again
  after the engine took the e-mail finds each PDF already held (by its SHA-256) and files nothing more.
- **The counters are close, not exact:** what an isolate counted in its last seconds before Cloudflare ends it is
  lost, and a write D1 kept but answered with an error is written again. They hold no company's id, route parameter or
  amount, but on a deployment with one or two companies the day's uploads and approvals are in effect that company's
  activity.
- **Deploy steps**, after the steps under "Going live":
  `npm run deploy` applies the migrations, then deploys ([runbook.md](runbook.md#deploy-added-20-november)). To check: `GET /v1/stats` answers today's counters, and a company's first digest is at
  `GET /v1/autopilot` after the Cron Trigger's next firing. The inbox queue on app.purseragent.com exists since
  18 December; for another deployment, once its mail routes to the Worker: `npx wrangler queues create <name>-inbox`, `npx wrangler queues create <name>-inbox-dlq`, put the commented
  `queues` block of the config in, deploy.

## Backups and restore

- **A company's backup** is its export: `GET /v1/export` (admin and read) plus each document from
  `/v1/documents/{sha256}`. It holds every row of every table except secrets (API key hashes, enrolment hashes, the
  webhook secret) and the raw bytes of inbound mail.
- **Restore** with `importTenant` (`cloud/src/restore.ts`) into a new, empty company in the same or a fresh database.
  It checks both hash chains from their genesis and every document against its SHA-256 before it writes anything,
  refuses a company that already holds bookkeeping data, and rewrites the document keys to the new company. Owners then
  make new API keys and set the webhook again; mail that was still queued must be sent again.
  `test/cloud-restore.test.ts` proves the round trip: every table, every document, both chains and the reports equal,
  on better-sqlite3 and, with `npm run test:d1`, on D1.
- **No command or route runs a restore yet.** It is a library function; running it against production D1 needs a
  one-off Worker or a script with the D1 binding. That is on the go-live list (`docs/go-live.md`).
- **D1 Time Travel** (Cloudflare's point-in-time restore of a whole database) is the backup for the database as a
  whole. Not checked against Cloudflare's documentation in this session (no external calls): before go-live, read
  Cloudflare's current D1 Time Travel page for the retention window on the plan used, and rehearse one restore of a
  copy with `wrangler d1 time-travel` into a scratch database. R2 has no point-in-time restore of its own here: the
  documents are written once under their hash and never changed, and the export lists them.

## Airwallex actions in Purser Cloud (14 Nov, off by default)

A signed-in company's payables can run at the Airwallex sandbox (test money), every step behind the CFO's passkey over
the exact terms. Built on Airwallex. Off until switched on; anything Airwallex cannot do runs on the simulated bank, and
the invoice says so.

- **New supplier:** the owner records how the account was confirmed; the payee's bank is asked through Airwallex
  (`/beneficiaries/verify_account`); the CFO signs the new supplier; then Airwallex's schema, validation and create run
  (`/beneficiaries/schema`, `/validate`, `/create`). The beneficiary id is on the invoice.
- **Pay:** planned on Airwallex's balances; a live quote (`/fx/quotes/create`) only for the shortfall, in the signed
  terms. After the signature: the conversion and the transfer, each with its request_id from the signed terms and
  `metadata.approval_sha256`; the sandbox simulation moves the transfer to PAID. The transfer id is on the invoice in full.
- **Pay all ready:** one batch proposal, one signature over its totals and lines; at Airwallex one batch transfer.
- **The menu (12 Dec 2026):** a pilot company's menu has its own group, Pilot: Pilot programme (`#/pilot`), Sandbox
  (`#/sandbox`, also for any sandbox company) and Onboarding progress (`#/onboarding`, `GET /v1/pilot/progress`: each
  checklist step done, open with the records it lacks, or outside Purser Cloud). The pages outside accounts payable
  (Receivables, Agents, Tokenisation) are left out of a pilot company's menu until an owner shows them (Settings,
  Menu; `POST /v1/company/pages`); every other company sees them until an owner hides them. Only the menu changes:
  their routes stay. Tests: `test/cloud-console-menu.test.ts`.
- **Finding invoices (12 Dec 2026, `cloud/src/invoiceList.ts`):** the Invoices list searches the supplier or the
  invoice number (case and accents aside), sorts by date (the issue date, else the day received), amount or due date,
  either way, and filters by status (the chips), supplier and a date range, over the invoices read so far (Load more
  reads on). Its totals are per currency, in integer cents. A converted total into the largest currency is shown only
  when every other currency has a rate Purser recorded, the FX advisor's conversions in `GET /v1/treasury` (the newest
  for the pair, either way round; the rate follows from the recorded buy and sell amounts), and it names each rate,
  its time and its proposal, marked indicative; otherwise there is none, and the currencies without a rate are said.
  No rate is made up. Tests: `test/console-invoice-list.test.ts`.
- **Pay selected (12 Dec 2026):** on Invoices, an owner ticks ready invoices (at most 20; a box in the header ticks the
  ready ones shown) and **Pay selected** sends them to the same route, `POST /v1/engine/batch`. It bypasses nothing:
  each invoice is planned as on its own, the batch waits for one passkey signature over every line's exact terms (the
  CFO's, or an owner's in a company with no CFO; above the limit nothing is paid without it), a key or a session alone
  approves nothing, and one cent changed is refused. The panel shows what the batch did per invoice: in the batch with
  its line's proposal (then its status once signed), or not, with the engine's reason. Tests:
  `test/cloud-pay-selected.test.ts`.
- **Money in:** a deposit simulation into the USD global account, booked (held in suspense until named).
- **Agent cards:** not part of these actions; they have their own gateway (`AwxCards`, below).

Locks, all off by default: the admin switches `awx_act` (and `awx_act_try` for /try companies), the daily caps
`awx_act_company_cents_day` (at most 20,000.00 since 10 Dec, for the pilots; was 1,000.00) and `awx_act_global_cents_day` (at most 200,000.00; was 5,000.00), test money only, and on the kit11
Worker `AWX_GATEWAY_WRITE=on`. Only kit11 holds the sandbox key (`AWX_ACT_CLIENT_ID` and `AWX_ACT_API_KEY` when set, else the Worker's
`AIRWALLEX_CLIENT_ID` and `AIRWALLEX_API_KEY`); Purser Cloud reaches it through the named entrypoint `AwxGateway`, which no HTTP request can reach. The
allow-list is `src/airwallex/gatewayRules.ts`. After a signature nothing falls back to another bank: the signed terms
name that bank's ids, so a failed payment stays failed with its reason and Pay plans it again.

Since 25 December 2026 the gateway also looks for itself. A transfer, a conversion or a batch's submit comes with the
signed terms and the passkey's signature (`cloud/src/engine/proofForGateway.ts`); before the key is used the gateway
checks, with its own verifier, that the call is exactly those terms and that the signature holds over them
(`worker/src/awxProof.ts`, `src/airwallex/gatewayProof.ts`; `test/awx-gateway-proof.test.ts`). For a batch it reads the
batch and its payments at Airwallex first. Without a signature it lets through at most 2,500.00 a payment and 10,000.00
a company a day (a conversion: the same, on what it buys; a conversion on its own always needs the signature). Code
asks the CFO above those amounts itself, whatever higher limit to pay alone the company signed
(`src/policy/aloneCap.ts`), so the gateway never has to stop such a payment. It checks every kind of passkey Purser
enrols: ES256, RS256 and ML-DSA. A proof that does not hold is always refused, and the payment is closed as not sent (a memory that does not answer is no refusal: the payment is not closed for it); a call with no proof at all is refused once kit11 has
`AWX_GATEWAY_PROOF=on`, to be set when both Workers run this version. It also keeps rules of its own, apart from the engine's. A company's keys count until its engine sent the first list of them; a later
key counts from the moment a key that already counts signed for it (the engine sends that signature along), or once the
gateway has known of it for as long as the engine makes a new key wait, so the owner of a lost phone is never shut out.
And in one UTC day it moves at most 20,000.00 for a company and 200,000.00 in all, signed or not; the same request_id
counts once (`test/awx-gateway-rules.test.ts`). A money call also shows the company's newest signed checkpoint. The gateway keeps the highest
one it saw, outside the database that holds the ledger: one that is older, another one under the same number, or one
signed by a key the record did not hand over to, is refused, nothing is sent, and an alarm goes out
(`worker/src/awxHead.ts`, `test/awx-gateway-head.test.ts`; after a real restore: docs/runbook.md, "Restore").
What it cannot tell is which person holds a key: who
may approve stays the engine's check. The gateway can also run as a Worker of its own, `purser-gateway`, that holds only
the key and this memory; there the proof is always required (docs/runbook.md, "The bank gateway in a Worker of its own").

The screenshots `docs/assets/cloud/console-airwallex-*.png` are from a local run with an in-memory stand-in in
Airwallex's place (ids start `local-standin-`), not from the sandbox.

## The agents' live sandbox cards (Agents tab)

Each agent can have its own virtual Visa card at the **Airwallex sandbox** (test money). The card's limits are the CFO
policy's. The CFO freezes and unfreezes it, or sets it back to the policy, with Face ID, on the Agents tab.

- **No key in Purser Cloud.** The Cloud asks the kit11 Worker's `AwxCards` entrypoint (`worker/src/awxCards.ts`) over a
  service binding (`AWX_CARDS` in `cloud/wrangler.try.jsonc`). No HTTP request reaches that entrypoint.
- **Allow-list** (`src/airwallex/cardGate.ts`): read cards, one card, card transactions, cardholders; create a card;
  update a card's status (ACTIVE or INACTIVE) or its limits, nothing else; a delegate cardholder for a new card; the
  sandbox's purchase simulation. Every body shape is checked. Anything else is refused before it is sent.
- **Never card data.** kit11 cuts every answer down to the last four digits. No full number, CVV or cardholder reaches
  the Cloud, its database, its logs or the page.
- **Every write is signed.** `POST /v1/cards/actions` writes the exact action down as canonical JSON. The passkey
  challenge is its SHA-256. `POST /v1/cards/actions/{id}/sign` checks the owner's own passkey over that hash, then runs it
  once. Signing the same action again answers the first result and sends nothing. A new card's `request_id` at Airwallex
  is that hash too.
- **Locks** (all off or zero unless set): the admin switch `awx_cards` (on/off, in `/v1/try/admin`), kit11's var
  `AWX_CARDS_WRITE=on`, never a `/try` test company, one card an agent, 3 a company, 20 writes a company a UTC day (60 in all).
- **Issuing check:** `GET /v1/cards/scope` answers `{ issuing: ok | forbidden | no_key | no_gateway | unavailable }`,
  one Airwallex read a minute at most, no card data.
- **Decline demo:** "Test: buy for …" has the agent try a purchase 5.00 EUR over its limit, through Airwallex's own
  purchase simulation, signed like any write. Airwallex declines it (`LIMIT_EXCEEDED`) and the decline shows with its id.
- Checked on this machine with a stand-in sandbox: `npx tsx test/browser/agent-cards.check.ts docs/assets/cloud`.

![The Sourcing agent's live card, frozen, with a declined over-limit purchase](assets/cloud/cloud-agents-card-1440.png)

### One live card per agent, and one cent over the limit (15 Nov)

- **One reading, two views.** `src/airwallex/agentCardSet.ts` sorts the sandbox's cards per agent, by nickname:
  - the live card is the one Purser Cloud pinned, else the newest active card that matches the CFO policy, else the newest active card;
  - every other card of the agent is an older test card, frozen or still to be frozen.
  - Purser Cloud's Agents tab and /airwallex's live block (`GET /api/awx/agent-cards` on kit11, read only, one read a minute, last four digits only) both use it.
- **Whose card it is.** The sandbox account is shared and every company's card has the same kind of nickname, so a card belongs to a company only when that company's own signed `issue` action made it. No company reads the list or adopts a card (24 Dec 2026), and ownership is asked again right before each call about a card. Only the demo, where nobody can act, shows the cards of Purser's own records (`src/airwallex/ownRecords.ts`).
- **A lost answer, or two signatures at once.** When Airwallex's answer to a new card is lost, the next `issue` for that agent sends the same request again (the same `request_id`, the first signature's limits), so there is never a second card. While one is running, another is refused.
- **The export.** `GET /v1/export` and the staged export give only cards the company issued itself. An older signed action over another card stays in the export with that card's ids withheld, and says so.
- **No tidy any more.** "Freeze older test cards" is refused: those cards are no company's.
- **One cent over.** "Test: L, then L + 0.01" is one signed action with two sandbox test purchases on the live card (Airwallex's simulated card transaction API). It needs the card's limits to match the CFO policy first. Airwallex's own answers, with their ids and times, are kept. `GET /v1/cards/edge/latest` serves only the recorded run (`RECORDED_EDGE_RUN` in `cloud/src/agentCards.ts`; a new one is served once its signed action's hash stands there). `npm run card-cent:record` writes it to `docs/runs/airwallex-card-cent-<date>.json`. /airwallex and /proof then show "Airwallex itself: L approved, L + 0.01 declined", computed from that file and linking it. With no file, they claim nothing.
- **The 6 Nov read is dated.** /airwallex's and /proof's line on the main run's cards now says it was read on 6 Nov, against that run's policy. It is not today's sandbox.
- **Payees who are people.** They are shown by initials only, in the read gateway and again in Purser Cloud (`src/airwallex/personName.ts`).

![The Support agent as it was until 24 Dec 2026: a live card adopted from the sandbox, an older test card frozen; neither is possible now](assets/cloud/cloud-agents-card-older-1440.png)

## Each agent's payment token, and its Apple Wallet pass (20 Nov)

- **A token per agent** (`src/policy/agentTokens.ts`). The agent pays with a Purser token (`ptok_…`), never with its
  card's number. The token is bound to a mandate made from the CFO's policy for that agent: its own Airwallex Issuing card
  (a Visa card, sandbox), its limits per purchase and per month, its merchant categories, euros only, 30 days at most.
  The ledger keeps the token's SHA-256 only. A payment is checked against the mandate and the policy as it stands now
  (the stricter wins) before any call to Airwallex; within it, the card's purchase window opens for that one charge.
  Revoking the agent (`revokePrincipal`) revokes its tokens in the same call. The card itself stays frozen at Airwallex
  outside Purser's windows, so its number alone is declined (`CARD_INACTIVE`). Not a Visa network token: no Visa Token
  Service or Airi credential is made. Live run: [runs/2026-11-20-partner-rails.md](runs/2026-11-20-partner-rails.md).
- **On the Agents tab** (`cloud/src/partnerView.ts`, `GET /v1/partner-rails`): each agent card shows its token (id and
  last four), mandate, status, uses and refusals, and each payment's T:0 reference; the Books tab shows "Booked in T:0"
  and the reconcile check. From the company's own records when its runner pushed them, else the recorded run, labelled.
- **Apple Wallet pass** (`cloud/src/walletPass.ts`, `cloud/src/walletPassRoutes.ts`): the agent's name, limits, the card's
  last four and status, signed with the company's Pass Type ID certificate (a detached PKCS#7 over manifest.json). Offered
  only when all five Worker secrets are set: `PASS_TYPE_ID`, `TEAM_ID`, `PASS_CERT_PEM`, `PASS_KEY_PEM`,
  `PASS_WWDR_PEM` (optional var `PASS_ORG_NAME`). Without them there is no button and the routes answer 404.

### What Max does for the Wallet pass

1. In the Apple Developer account: Certificates, Identifiers & Profiles > Identifiers > + > Pass Type IDs. Register one,
   e.g. `pass.com.purser.agents`. That string is `PASS_TYPE_ID`.
2. Identifiers > that Pass Type ID > Create Certificate. Make a CSR on a Mac (Keychain Access > Certificate Assistant >
   Request a Certificate From a Certificate Authority, saved to disk), upload it, download `pass.cer`.
3. The team id is under Membership details (10 characters). That is `TEAM_ID`.
4. Apple's WWDR intermediate: download "Worldwide Developer Relations - G4" from apple.com/certificateauthority.
5. Convert, on the Mac (no file goes in git):
   `openssl x509 -inform der -in pass.cer -out pass.pem`;
   export the key from Keychain Access as `pass.p12`, then
   `openssl pkcs12 -in pass.p12 -nocerts -nodes -legacy | openssl pkcs8 -topk8 -nocrypt -out pass.key.pem`;
   `openssl x509 -inform der -in AppleWWDRCAG4.cer -out wwdr.pem`.
6. Set the secrets on the Worker: `wrangler secret put PASS_TYPE_ID`, `TEAM_ID`, `PASS_CERT_PEM` (paste pass.pem),
   `PASS_KEY_PEM` (pass.key.pem), `PASS_WWDR_PEM` (wwdr.pem), then delete the local key files. On the next deploy the
   Agents tab shows "Add to Apple Wallet" on each agent with a card.
