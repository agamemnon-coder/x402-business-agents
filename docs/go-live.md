<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser Cloud: before real money

**Every item the reviews named before real customers and real money, with where it stands and who does it.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Items before real money: 19; 7 done, 8 partly, 4 open](https://img.shields.io/badge/items-19_%C2%B7_6_done%2C_9_partly%2C_4_open-007f78?style=flat-square&labelColor=0b1c2c)](#the-items)&nbsp;[![Nothing here is in production](https://img.shields.io/badge/in_production-nothing-46596a?style=flat-square&labelColor=0b1c2c)](#how-to-read-it)&nbsp;[![The public test preview: test companies, test money on a simulated bank](https://img.shields.io/badge/preview-test_companies_%C2%B7_simulated_bank-007f78?style=flat-square&labelColor=0b1c2c)](https://purser-try.max-31b.workers.dev/try)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[How to read it](#how-to-read-it) · [The items](#the-items) · [Runbook](runbook.md) · [Purser Cloud](cloud.md) · [Security](security.md) · [Controls](controls.md)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/go-live-dark.svg"><img src="assets/pages/go-live-light.svg" alt="Before real money: 19 items, 7 done, 8 partly, 4 open, and the open ones with who does them; nothing is in production (animated)" width="100%"></picture>

## How to read it

Every item the reviews named before real customers and real money, with where it stands.

- **Done** means built and tested in this repo, with the evidence.
- **Partly** says what is missing.
- **Who** is Max (an account, a contract, a setting only the owner can make) or code.

The cloud is not live: Purser Cloud runs publicly as a test preview at purser-try.max-31b.workers.dev/try: test
companies, test money on a simulated bank. Its console's hosted preview exists but is private (behind an access key),
no customer uses it, and nothing here is in production.

The rows are as written on 9 November, except "Live sandbox confirmation of fees and field limits" and "Airwallex
accounts through Purser (platform)", which carry the sandbox runs of 10 November
([connected accounts](runs/2026-11-10-connected-accounts-sandbox.md),
[three test companies end to end](runs/2026-11-10-platform-e2e.md)). The hosted preview is not worked into the rows yet.

## The items

```mermaid
%%{init: {"themeVariables": {"pie1": "#f59e0b", "pie2": "#10b981", "pie3": "#f43f5e", "pie4": "#14b8a6"}}}%%
pie showData
  title Before real money: the items by status
  "Partly" : 9
  "Done" : 5
  "Open" : 4
  "Done, not exercised" : 1
```

<sub>Record: [the table below](go-live.md#the-items), counted by `test/docs-charts.test.ts`: 19 items; Done 5, Done (not exercised) 1, Partly 9, Open 4.</sub>

| Item | Status | Evidence / what is missing | Who |
|---|---|---|---|
| One source of truth for the books | Partly | The payables inbox now posts its accruals into the stored ledger (`89ba10e`), and the cloud computes its reports from that ledger (`test/cloud-sync.test.ts`: the cloud's trial balance, P&L, balance sheet and VAT equal the runner's). The Kit 11 journal (`CHART`, mirrored to T:0) is still a separate chart; folding it in is open. Design for the smallest safe change (a parity guard, then one reader at a time, after 15 November): [plans/books-one-source.md](plans/books-one-source.md). | Code |
| Period locks everywhere | Done | Month and year closes lock posting through the latest locked month (`src/ledger/close.ts`, `src/ledger/core.ts`); the vault keeps closed months closed (`7e3acd2`); the books push to Xero or Exact refuses an entry dated in a closed month (`test/books-period-lock.test.ts`); every export checks the lock (`src/ledger/periodLock.ts`): a closed month's DATEV batch is written fixed, an entry written into a month after it closed stops the DATEV batch, the accountant's month export (payables page 409, vault refused), the ledger CSV and the GL journal, shows in the ledger JSON, and the GL CSV says per line whether its month is closed (`test/exports-period-lock.test.ts`). | Code |
| Reconcile path for stuck money | Done | `npm run reconcile -- --holds` lists stuck holds and releases one only when the money is accounted for or a strict Airwallex lookup finds nothing (`40cd9ee`); hourly reconciliation and its alerts in `src/ops/health.ts`. | Code |
| Live sandbox confirmation of fees and field limits | Partly | Both payout reasons (`goods_purchased`, `professional_business_services`) and a 140-character reference were accepted by Airwallex's sandbox `transfers/validate` on 9 November (3 calls); the cap is enforced (`61784f7`). On 10 November the sandbox charged EUR 13.41 on a EUR 5.00 SWIFT payout and EUR 2.69 on a EUR 4.84 SEPA payout ([connected accounts](runs/2026-11-10-connected-accounts-sandbox.md), [end to end](runs/2026-11-10-platform-e2e.md)). Beneficiary name length is not confirmed. | Code (one more sandbox call, with Max's ok) |
| Cloud database: safe concurrent writes | Partly | Guard rows and compare-and-swap instead of locks (`c6cd861`), proven on local D1 under workerd (`634b75a`, `npm run test:d1`). Not yet run against a real Cloudflare D1 database. | Code, after Max's Cloudflare account |
| WAF and edge rate limits | Open | The Worker limits requests per key, per session and per address on sign-in, and counts failed sign-ins (`cloud/src/app.ts`); a Cloudflare WAF / rate-limiting rule in front of it is not set. | Max (Cloudflare dashboard) |
| Monitoring and alerts | Partly | `GET /v1/health` for an uptime monitor, `GET /v1/status` for owners, structured logs without secrets or account numbers, signed alert webhooks with retries and a cap (`test/cloud-golive.test.ts`). An uptime monitor pointed at `/v1/health` and a webhook receiver are not set up; the SLOs and the monitor's configuration are in [ops/slo.md](ops/slo.md). | Max (monitor, receiver) |
| Quotas | Done | Mail per company per day in messages and bytes, counted before storing (`6e42f01`); requests per minute; webhook events per hour; sign-in challenges per company. | Code |
| Export staging for large companies | Done | `POST /v1/export/staged` builds the export into R2 in parts (one table's rows per part, each with its SHA-256 in a manifest) behind HMAC-signed 15-minute links that need no key; one at a time per company (checked at commit), a size limit (413, nothing kept), kept a day then swept; every export and manifest download in the security events; `joinStagedExport` feeds a restore (`5cec515`, `test/cloud-export-staging.test.ts`). The build still runs inside the request, one table in memory at a time; a queue is a later step. | Code |
| Backups and restore | Partly | Export → import round trip with chain and document checks (`cloud/src/restore.ts`, `test/cloud-restore.test.ts`), also from a staged export (`joinStagedExport`); no command or route runs it in production yet; D1 Time Travel not rehearsed (`docs/cloud.md`). Targets, what is and is not backed up, and the drill: [ops/backup-and-restore.md](ops/backup-and-restore.md). | Code; rehearsal after Max's Cloudflare account |
| Retention and erasure | Done | Erasure keeps the books and removes personal data; a closed or offboarded company is purged after a 30-day grace period, or seven full years after its last record only on its recorded instruction to archive (30 November), documents and mail included, no other company touched (`test/cloud-retention.test.ts`, `test/cloud-offboarding.test.ts`, on D1 and R2 with `npm run test:d1`). | Code |
| Legal: terms, privacy notice, data processing agreement | Partly | Drafted, none reviewed by a lawyer and none signed (30 November): the public privacy notice [/privacy](../src/redesign/privacy.ts), with Purser's own Art. 13 notice; a [data processing agreement template](compliance/templates/dpa.md); templates for [terms of service](compliance/templates/terms-of-service.md) and a [pilot agreement](compliance/templates/pilot-agreement.md). GDPR Art. 28 stays a gap in [controls.md](compliance/controls.md) until a DPA is signed. No company is registered yet. | Max, with a lawyer |
| Airwallex production account | Open | Everything runs on the sandbox. | Max |
| Airwallex accounts through Purser (platform) | Partly | Built behind `AIRWALLEX_PLATFORM=on`, tested against a fake Airwallex and, on 10 November, in Airwallex's sandbox: 3 connected accounts ACTIVE; a EUR 5.00 payout on a test company's behalf PAID (`a9460dba-f31b-4111-be58-6d9a9e71adb1`, settlement simulated) with Purser's fee sent as `application_fee_options` and accepted at exactly EUR 0.05; an end-to-end run with 1 payout PAID and 3 refused by Airwallex, which wants the paying company's registration number ([connected accounts](runs/2026-11-10-connected-accounts-sandbox.md), [end to end](runs/2026-11-10-platform-e2e.md)). What is built: an owner opens the company's account from the console, Airwallex's hosted onboarding, status from `account.*` webhooks, payouts with `x-on-behalf-of`, the paying account and any Purser fee in the signed terms (`docs/airwallex-platform.md`, `test/airwallex-platform.test.ts`, `test/cloud-awx-platform.test.ts`). The fee sits behind a second flag, `AIRWALLEX_PLATFORM_FEE=on`; it goes with the payout as `application_fee_options`, which the sandbox accepted on 10 November. (On 9 November our sandbox answered `accounts/create` with "This account cannot onboard business accounts"; Airwallex enabled connected accounts on 10 November.) Still open with Airwallex: the hosted onboarding template id; whether rates, quotes and conversions accept `x-on-behalf-of`; payouts from accounts opened as non-registered sole traders (refused on 10 November); the signature scheme of platform `account.*` webhooks; the live (non-simulated) settlement. The cloud Worker does not wire a real rail yet (the Airwallex client is Node-only). | Max (Airwallex), then code |
| Domain, Email Routing, SPF / DKIM / DMARC | Open | The Worker's e-mail handler and per-company addresses are built (`cloud/src/mail.ts`); incoming SPF, DKIM and DMARC results are read, tested with header fixtures only; no domain, so no Email Routing and no mail authentication records. | Max (domain); code checks after |
| Secrets in Cloudflare | Partly | The Worker reads `SESSION_SECRET` and `ADMIN_TOKEN_SHA256` only from Worker secrets and refuses to start without the first (`cloud/src/worker.ts`); nothing secret is in git. No production deployment exists yet, so no production secret is set. | Max (at deploy) |
| Platform on-behalf-of through a Purser-held service | Open | Red team 6: the paying account now comes from a binding Purser Cloud signs (`src/airwallex/binding.ts`), checked before planning and before paying, and Purser's fee is capped at 100 bps and goes only to the binding's fee account. Still, in this build the runner holds the platform key and sets `x-on-behalf-of` itself. Before production: a service Purser holds makes every on-behalf-of call after checking the binding and the approval; the runner keeps no platform key; the production public key is pinned (`PURSER_PLATFORM_PUBLIC_KEY`) and the Worker gets `bindingKey`, `feeAccount` and `termsVersion` as secrets (design note in `docs/airwallex-platform.md`). | Code, then Max (keys) |
| Owner recovery | Partly | **Built; it needs a second admin.** **There is one platform admin today, so no recovery can be made until a second person holds a named admin key ([owner step](security/owner-actions.md#a-second-platform-admin-key-for-owner-recoveries-20-november)).** The only owner lost their passkey: two platform admins, each with a named admin key (one asks, saying how the owner was checked out of band: `video_call`, `in_person` or `phone_callback`; a different one approves; since 20 November, `test/cloud-recovery-two-admins.test.ts`), issue a one-time recovery key for one owner of one company: 24 hours, good only for that owner's passkey enrolment. The old passkeys and sessions go in the same write as the new passkey; revoking the key cancels its enrolment; one open recovery per company; recorded in security events and sent to the webhook (`f3174ec`, `test/cloud-recovery.test.ts`: full flow, reuse, expiry, another company, a non-owner, a racing sign-in). Red team 6: the same write also revokes every key behind the owner (and the keys those made), cancels every invite the owner or those keys started, bumps `session_gen` in SQL at commit, and the `recovery.completed` event lists the last 30 days of owners added, owner passkeys, keys made and webhooks set (host only), for the owners to check (`test/cloud-rt6.test.ts`). | Code |
| Incident runbook | Done (not exercised) | `docs/runbook.md`, section "Purser Cloud": D1 or R2 down, a leaked key, session secret or admin token, a compromised company, owner recovery, runaway mail, webhook abuse, restore. Each step says tested or not yet exercised; D1 Time Travel and Email Routing's behaviour on a failed handler are marked to verify against Cloudflare's documentation. | Code; rehearsal after Max's Cloudflare account |
