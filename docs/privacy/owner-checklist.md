# Privacy: what only the owner can do

> **An engineering inventory, not legal advice.** These are the steps the code cannot take: they need the owner's
> identity, a signature, a choice of law, or an account setting at a provider. Each says what the repository records
> today and where. Nothing here is done yet unless it says so. Written 30 November 2026; test money only.

What is stored and why is in [data-inventory.md](data-inventory.md); for how long, in [retention.md](retention.md); the
record of processing and the transfers, in [docs/compliance/gdpr.md](../compliance/gdpr.md) and
[docs/compliance/transfers.md](../compliance/transfers.md).

## Before any real company's data

| # | What | Why only the owner | What the repository records today |
|---|---|---|---|
| 1 | **Name the legal entity**: its name and its KvK number, on /privacy and in each agreement | Facts the repository does not hold | Since 30 November /privacy names the controller as it is (the maintainer, a private person; no company registered yet) and claims no KvK registration; `COMPANY_LEGAL` in [src/redesign/privacy.ts](../../src/redesign/privacy.ts) is empty (a `TODO(owner)`) until a company exists |
| 2 | **Confirm the roles, legal bases and retention periods with an adviser** (a Dutch tax adviser or lawyer, and a privacy professional), the 180 days for the demo's feedback included | Legal judgement | The engineering team's reading only ([data-inventory.md](data-inventory.md#roles), [retention.md](retention.md)) |
| 3 | **Sign a data processing agreement with each company** (GDPR Art. 28; a *verwerkersovereenkomst*) | A contract between the owner's entity and the company | A template exists, signed with nobody ([templates/dpa.md](../compliance/templates/dpa.md)) |
| 4 | **Agree terms that cover processing with each subprocessor** that receives personal data (17, listed on /privacy and in the [register](../compliance/third-parties.md)) | Accounts and contracts with the providers | Every account is a test or developer account on the provider's standard terms; no agreement is recorded ([third-parties.json](../compliance/third-parties.json), `contract`) |
| 5 | **Put a transfer mechanism in place for each recipient outside the EU** (Anthropic, Resend and Twilio are in the United States; the location of several others is not recorded) | A choice between mechanisms (Standard Contractual Clauses, the EU-US Data Privacy Framework where the provider is listed), made with the adviser | None in place or recorded; whether a provider is listed under the Data Privacy Framework has not been checked ([transfers.md](../compliance/transfers.md)) |
| 6 | **Ask Anthropic about zero data retention** for the API key the engine and the runner use, or record why not | An agreement between the owner's account and Anthropic; whether it is offered to the account is Anthropic's decision | Nothing recorded: the key is a developer key on Anthropic's standard terms ([third-parties.json](../compliance/third-parties.json), `anthropic`) |
| 7 | **Decide with the adviser whether a fuller DPIA is needed** before real data (GDPR Art. 35) | Legal judgement | A DPIA for the agents ([gdpr.md](../compliance/gdpr.md#dpia-for-the-agents-art-35)) and, since 30 November, a draft DPIA for Purser Cloud as a whole, checked against the AP's list ([dpia-purser-cloud.md](../compliance/dpia-purser-cloud.md)); neither reviewed |
| 12 | **Record each provider's contracting entity and country, and check its Data Privacy Framework listing** (30 November, compliance review) | Facts from each provider's own terms and the DPF list, on a date | Every provider's `transfer` in [third-parties.json](../compliance/third-parties.json) says "not recorded" and "not checked"; fill them in, then `npm run compliance:controls`. For each recipient still outside the EEA without adequacy, a [transfer impact assessment](../compliance/templates/tia.md) |
| 13 | **Have the legitimate-interest assessments reviewed**, and decide on Ask Purser's transfer (R11) | Legal judgement | Drafts in [legitimate-interest.md](../compliance/legitimate-interest.md); R11 passes only once Anthropic's transfer has a safeguard |
| 14 | **Confirm the 48-hour breach notice to companies can be kept**, and name a deputy | One person today | The DPA template says 48 hours with an owner-confirm note ([incident-response.md](../compliance/incident-response.md#personal-data-breaches)); the [breach register](../compliance/breach-register.md) is empty |
| 15 | **Name a trusted second person for break-glass** and fill the placeholders | Trust and accounts | [backup-and-restore.md](../ops/backup-and-restore.md#break-glass): nobody holds access but the maintainer |
| 16 | **Set up the external monitor** (Better Stack, UptimeRobot or Checkly) with a dedicated read-only demo key | An account at the provider | Configuration only in [slo.md](../ops/slo.md); no account made |
| 17 | **Run the first restore drill** and record it | Access to the Cloudflare account | Never rehearsed ([backup-and-restore.md](../ops/backup-and-restore.md#the-restore-drill)) |
| 18 | **Fill in the AI literacy record** for each person who works with Purser's AI | Knowing who read or was taught what | Empty ([ai-literacy-record.md](../compliance/ai-literacy-record.md)) |
| 19 | **Confirm the 30-day grace period after leaving**, and decide about companies closed before 30 November (their purge day is still seven years out) | Legal judgement; contact with those companies (none real today) | [retention.md](retention.md#open-items) |
| 20 | **Have the pilot agreement and the terms of service reviewed by a lawyer** before offering either | Legal judgement; a company to sign as | Drafts: [pilot-agreement.md](../compliance/templates/pilot-agreement.md), [terms-of-service.md](../compliance/templates/terms-of-service.md) |

## On each Purser Cloud deployment (purser-cloud, purser-try)

| # | What | How | What happens without it |
|---|---|---|---|
| 8 | **Set the sealing key** `OAUTH_TOKEN_KEY`: 32 random bytes, base64 | `openssl rand -base64 32`, piped into `npx wrangler secret put OAUTH_TOKEN_KEY` (with `-c cloud/wrangler.try.jsonc` for the demo). Keep a copy where the other Worker secrets are kept: losing it means every company sets its webhook, alert targets and chat hooks again and connects its OAuth accounts again | The cloud stores no new webhook, alert target or chat hook (it answers 409 and names the key), and the rows written before 30 November stay in plain text, still working. With the key, the daily job seals those rows ([data-inventory.md](data-inventory.md#secrets-at-rest-in-purser-cloud)) |
| 9 | **Deploy the configuration with invocation logs off** (`cloud/wrangler.jsonc`, `cloud/wrangler.try.jsonc`) | The next deploy of each Worker | Until then Cloudflare keeps each request's full URL, which can carry an OAuth code and state or an export link's signature |
| 10 | **Check how long Workers Logs keep log lines on the account's plan**, and whether invocation logs kept before the change can be removed sooner | The Cloudflare dashboard | Those lines stay for the plan's period ([data-inventory.md](data-inventory.md#purser-cloud-logs)) |
| 11 | **Decide on the relay's invocation logs** (`worker/wrangler.jsonc`, still on) | Look at which of the relay's URLs carry a secret in the query, then switch them off or move the secret | Outside this change; unchanged |

## Kept as the owner's decision

- Whether the e-mails invoices came in must be kept with the books, or only their attachments
  ([retention.md](retention.md#what-is-not-minimised-and-why)).
- The privacy contact on /privacy is the address the owner asked to publish; a role address could replace it.
