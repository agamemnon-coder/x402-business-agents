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
| 1 | **Name the legal entity**: its name and its KvK number, on /privacy and in each agreement | Facts the repository does not hold | **Done 21 December 2026** for /privacy and the record: Purser, an eenmanszaak, KvK 99470160 (`COMPANY_LEGAL` in [src/redesign/privacy.ts](../../src/redesign/privacy.ts); `PURSER_CONTROLLER` in [src/compliance/gdpr.ts](../../src/compliance/gdpr.ts)). Left: no visiting address is published (`address: null`); whether the site must show one is the legal pages' question (Counsel: open); each agreement names the entity when signed |
| 2 | **Confirm the roles, legal bases and retention periods with an adviser** (a Dutch tax adviser or lawyer, and a privacy professional), the 180 days for the demo's feedback included | Legal judgement | The engineering team's reading only ([data-inventory.md](data-inventory.md#roles), [retention.md](retention.md)) |
| 3 | **Sign a data processing agreement with each company** (GDPR Art. 28; a *verwerkersovereenkomst*) | A contract between the owner's entity and the company | A template exists, signed with nobody ([templates/dpa.md](../compliance/templates/dpa.md)) |
| 4 | **Agree terms that cover processing with each subprocessor** that receives personal data (22 since 21 December 2026, listed on /privacy and in the [register](../compliance/third-parties.md)) | Accounts and contracts with the providers | Every account is a test or developer account on the provider's standard terms; no agreement is recorded ([third-parties.json](../compliance/third-parties.json), `contract`) |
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
| 9 | **Deploy the configuration with invocation logs off** (`cloud/wrangler.jsonc`, `cloud/wrangler.try.jsonc`, and since 21 December 2026 `worker/wrangler.jsonc`) | The next deploy of each Worker (`npm run relay:deploy` for the site's) | Until then Cloudflare keeps each request's full URL (an OAuth code, an export link's signature), its headers and, for the site, the visitor's location fields (`request.cf`: city, postal code, latitude, longitude) |
| 10 | **Check how long Workers Logs keep log lines on the account's plan** (Cloudflare documents 7 days as the maximum), and whether invocation logs kept before the change can be removed sooner | The Cloudflare dashboard | Those lines stay for the plan's period ([data-inventory.md](data-inventory.md#purser-cloud-logs)) |
| 11 | **After the site Worker's deploy, open one of its log lines in the dashboard** and confirm it carries no `request.cf` field, no URL query and no header | Workers & Pages, kit11, Logs | Done in code (`worker/src/requestLine.ts`, `test/workers-observability.test.ts`); what Cloudflare attaches to a line is its own metadata, which only the dashboard shows |
| 21 | **Confirm `privacy@purseragent.com` and `security@purseragent.com` reach you** (Cloudflare Email Routing to your mailbox) | Send a test message to each | /privacy publishes `privacy@` since 21 December 2026 (it published your personal address before); security.txt names `security@` |
| 22 | **Answer requests about people's data with the routes** and keep the register | [data-subject-requests.md](data-subject-requests.md): one month, identity checked against what you hold, the pilot request's export and erasure (`POST /api/pilot-requests/subject`) | The register there is empty: none has arrived |
| 23 | **Add Axiom to the third-party register** (entity, region, terms) before setting `LOG_SINK_URL`, or leave it unset | Facts from Axiom's terms | Not in the register; the record lists it as a gap ([gdpr.md](../compliance/gdpr.md#every-flow-checked-21-december-2026)) |
| 24 | **Keep one EU channel for pilot notices**, or record Telegram's, CallMeBot's and Discord's entity and terms | Worker secrets (`PILOT_*`) and the register | Since 22 December 2026 a notice there holds a reference only; older ones name the person and are deleted by hand ([transfers.md](../compliance/transfers.md#transfer-impact-notes-per-recipient)) |
| 25 | **Have counsel look at the points marked "Counsel: open"** in [gdpr.md](../compliance/gdpr.md), [transfers.md](../compliance/transfers.md), [legitimate-interest.md](../compliance/legitimate-interest.md) and [data-subject-requests.md](data-subject-requests.md) | Legal judgement | Engineering readings only |

## Kept as the owner's decision

- Whether the e-mails invoices came in must be kept with the books, or only their attachments
  ([retention.md](retention.md#what-is-not-minimised-and-why)).
- The privacy contact on /privacy: since 21 December 2026 the role address `privacy@purseragent.com`, in place of the personal address published before.
