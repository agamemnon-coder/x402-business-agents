<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# DPIA: Purser Cloud as a whole

**The data protection impact assessment (GDPR Art. 35) for Purser Cloud: the companies' books in one multi-tenant store, passkeys, alert channels, the transfers to the United States and the public chain. A draft for an adviser's review.**

[![Draft](../assets/badges/status-draft-46596a.svg)](#document-control)&nbsp;[![GDPR Art. 35](../assets/badges/GDPR-Art._35-007f78.svg)](gdpr.md)&nbsp;[![Reviewed by an adviser: no](../assets/badges/reviewed_by_an_adviser-no-46596a.svg)](#document-control)&nbsp;[![Not legal advice](../assets/badges/legal_advice-no-46596a.svg)](#document-control)

[Is one required](#is-one-required) · [Description](#description) · [Necessity](#necessity-and-proportionality) · [Risks](#risks-and-measures) · [Public chain](#the-public-chain) · [Actions](#action-plan) · [Sign-off](#consultation-and-sign-off)

</div>

## Document control

| Owner | Version | Written | Review by | Reviewed by an adviser | Data protection officer | People consulted |
|---|---|---|---|---|---|---|
| The owner of Purser (eenmanszaak, KvK 99470160); in a deployment, the company (controller) adopts what concerns its data | 0.3 (draft; 21 December 2026: AI agents on invoices, the pilot form's sign-in, AI Gateway, logs, rights in product) | 30 November 2026; the data from the code and the measures of 5 December added the same week | Before any real company's data, and on any change of a store, a provider or a flow | No | None appointed | None |

> [!IMPORTANT]
> **A draft, not legal advice; not reviewed by an adviser.** Test money only. No customer's books are held yet. The trial keeps the invoices a visitor uploads for 7 days.
> It extends the DPIA for the agents ([gdpr.md](gdpr.md#dpia-for-the-agents-art-35)) to Purser Cloud as a whole. For a
> company's data the company is the controller and owns its DPIA (Art. 35); Purser, as processor, gives it this
> assessment to start from (Art. 28(3)(f), [DPA](templates/dpa.md#8-breaches-and-impact-assessments)). For its own
> activities ([gdpr.md](gdpr.md#purser-as-controller-art-301-and-art-13)) Purser is controller and this is its own.

## Is one required

**The Autoriteit Persoonsgegevens' list** of processing that always needs a DPIA ("Besluit lijst verwerkingen
persoonsgegevens waarvoor een gegevensbeschermingseffectbeoordeling (DPIA) verplicht is", Staatscourant 2019, 64418;
[wetten.overheid.nl](https://wetten.overheid.nl/BWBR0042812/2019-11-27/0)), checked item by item. The list is not
exhaustive; the assessment below is the maintainer's reading, for the adviser to confirm.

| # | AP list item | Applies to Purser Cloud? |
|---|---|---|
| 1 | Covert investigation | No |
| 2 | Blacklists | No: no list of people is kept or shared; a supplier whose bank details changed is held for a check, per company |
| 3 | Fraud prevention (large-scale processing or systematic monitoring to fight fraud) | **Possibly, at scale.** Every supplier invoice is checked for fraud (changed bank details, look-alike names, planted instructions). Not large-scale today (test data); it would be with many companies |
| 4 | Credit scores | No |
| 5 | Financial situation (large-scale processing or systematic monitoring of financial data from which a person's income, wealth or spending can be derived) | **Possibly, at scale.** The books are companies' data, but a sole trader's books show a natural person's income and spending; payments, bank details and transactions are exactly the examples the list gives |
| 6 | Genetic data | No |
| 7 | Health data | No (none intended; a document a supplier sends can carry anything) |
| 8 | Data shared in partnerships | No |
| 9 | Camera surveillance | No |
| 10 | Flexible camera surveillance | No |
| 11 | Monitoring employees | **Partly.** Purser records which person approved which payment and keeps a security log of sign-ins: not systematic monitoring of behaviour, but a company's staff are its data subjects |
| 12 | Location data | No: a network address is cut to its network and used against abuse only |
| 13 | Communication data (large-scale or systematic processing of communications, metadata included) | **Possibly, at scale.** E-mails that bring invoices are stored as received (`inbound_mail`), sender included |
| 14 | Internet of things | No |
| 15 | Profiling | For security only, since 25 December 2026: Sentinel Guard counts how a person normally acts (days per hour, country, kind of act, class of the highest amount) to see a stolen session. No evaluation of a person's work, no decision about them ([assessment](legitimate-interest.md#r6)) |
| 16 | Observing and influencing behaviour | No |
| 17 | Biometric data to identify a person | **No.** A passkey's biometric check (Face ID, a fingerprint) happens on the person's own device; Purser receives a public key and a signature, never biometric data |

**The EDPB's criteria** (WP248 rev.01; two or more usually mean a DPIA): *sensitive or highly personal data*
(financial data counts), *innovative technology* (AI models read documents), *large scale* (once many companies use
it), *data concerning vulnerable people* (employees, in relation to their employer, for the approval records).
**Conclusion: a DPIA is required, or at the least prudent, before real companies' data; this is it, in draft.**

## Description

```mermaid
flowchart LR
  subgraph C["A company (controller)"]
    S["Staff: owners, CFO,<br/>accountants"]
    R["Its runner<br/>(own machine)"]
  end
  subgraph PC["Purser Cloud (Purser, processor)"]
    D1[("D1, EU jurisdiction<br/>every company's rows, scoped<br/>by tenant_id; documents, e-mails")]
    D2[("D1, demo and trial<br/>the demo's and the trial's<br/>rows and invoices; western<br/>Europe asked for, no guarantee")]
    DO[("Durable Objects<br/>each company's engine; EU if made<br/>since 30 Nov, older ones not pinned")]
  end
  S -->|"passkey sign-in<br/>and approvals"| PC
  R -->|"push: books,<br/>audit chain"| PC
  PC -->|"alerts: amount,<br/>payee, link"| AL["Cloudflare or Resend,<br/>Twilio (US), Slack,<br/>Teams, push"]
  PC -->|"invoice text,<br/>questions"| AN["Anthropic (US)"]
  R -->|"addresses, amounts,<br/>hashes"| CH["Alta public testnet<br/>(every node)"]
```

| Element | What |
|---|---|
| **Multi-tenant books** | One D1 database for every company (the demo and the trial have their own, [where-data-is-processed.md](../privacy/where-data-is-processed.md)); each row carries the company's `tenant_id` and every query is scoped by it ([cloud/src/tenant.ts](../../cloud/src/tenant.ts)); each company's engine in its own Durable Object; documents and e-mails in the same database under the company's prefix, while there is no R2 bucket ([cloud/src/blobsSql.ts](../../cloud/src/blobsSql.ts)) |
| **Passkeys** | Sign-in and payment approvals: the public key, its counter, signatures over the SHA-256 of the exact terms, a label (often the person's name) |
| **Alert channels** | When a payment waits: e-mail (Cloudflare's Email Sending, or Resend where its key is set), WhatsApp (Twilio), Slack, Teams, web push. The message names the amount, the payee and a link; nothing in it approves. Targets sealed at rest |
| **US transfers** | Anthropic (invoice reading, the agents, reviews, Ask Purser), Resend and Twilio (alerts): what their own terms name is recorded (22 December 2026), not confirmed for Purser's accounts ([transfers.md](transfers.md)) |
| **The public chain** | Agent payments on Alta's public testnet: addresses, amounts and hashes, copied to every node, never erasable |
| **People** | The companies' staff; suppliers and customers who are sole traders, and their contacts; people named as alert targets; for Purser's own activities, visitors and people who write to Purser |

## The data, from the code

Each category as the code stores it, with the table or store that holds it (every table is classified in
[data-classification.md](../security/data-classification.md), held to the code by `test/data-classification.test.ts`),
why it is there and how it is protected. Read from `main` at v1.8.1 and the ASVS changes of 5 December 2026.

| Category (people) | Where in the code | Purpose | Protection | Kept |
|---|---|---|---|---|
| Staff identity: name, e-mail, role (staff) | D1 `users` (`cloud/src/tenant.ts` scopes it) | Who may sign in, approve and be told | Restricted; tenant-scoped; erased on request (`cloud/src/privacy.ts` `eraseUser`) | While the person is a member |
| Sign-in: passkey public key and counter, sessions, linked Google/Microsoft/GitHub/Apple identities (staff) | D1 `credentials`, `sessions`, `oidc_identities` (`cloud/src/auth.ts`, `cloud/src/sessions.ts`, `cloud/src/oidc.ts`) | Authentication | No biometric or private key ever reaches Purser; sessions end on passkey removal; OIDC reads only and asks a fresh provider sign-in (`max_age`) | Until removed or expired |
| The person's acceptance of the privacy notice, its version and time (staff) | D1 `security_events`, kind `privacy.accepted` (`cloud/src/app.ts`, since 5 Dec) | Proof of opt-in consent before use (ASVS V8.3.3) | Tenant-scoped, read by the company's owners | With the company's security log |
| Security events: actor, network address, route (staff, visitors) | D1 `security_events`, `security_log` (`cloud/src/securityLog.ts`, `securityAudit.ts`) | Detecting attacks and misuse | Append-only; the person whose own passkey changed is told (since 5 Dec) | The security log's retention ([retention.md](../privacy/retention.md)) |
| Books: suppliers, customers (sole traders among them), bank details, invoices, payments | D1 `vendors`, `invoices`, `payments`, `transactions`, ledger tables (`cloud/src/sync.ts`) | Bookkeeping and payment approval | Tenant-scoped; encrypted at rest by Cloudflare (recorded, [at-rest-platform-2026-12-05.json](../evidence/at-rest-platform-2026-12-05.json)); on the runner only on an encrypted volume (`src/ops/startGate.ts`) | While the company uses Purser, then 30 days after it leaves, or seven years only if it asks for an archive |
| Documents and e-mails (supplier staff named in them) | D1, or R2 once a bucket is bound, under `t/<tenant>/` (`cloud/src/sync.ts`, `cloud/src/mail.ts`) and the company's Durable Object | The source of each booking | Since 22 December encrypted by Purser under the company's own key (`cloud/src/sealedFiles.ts`), not end to end; scanned for malicious content before storage (`src/lib/fileScan.ts`, since 5 Dec); served as downloads only | As the books |
| Alert targets: phone numbers, e-mail addresses, chat hooks (staff, named recipients) | D1 `alert_targets`, `chat_hooks`, `webhooks` | Telling people a payment waits | Sealed at rest, bound to their row (`cloud/src/sealedFields.ts`) | Until removed |
| Request logs (visitors, staff) | Workers Logs | Operating the service | The route's pattern only, never a URL or a body (`cloud/src/app.ts`); the site Worker's line the method, path, status and time, nothing of the visitor (`worker/src/requestLine.ts`); no invocation logs in any Worker since 21 December 2026 (no URL query, header or `request.cf` location) | At most 7 days (Cloudflare's documented maximum; the plan's own period to be confirmed) |
| A pilot request, and the form's sign-in (people asking for a pilot; Purser controls) | The site Worker's Durable Object, "pilot" instance (`worker/src/pilotDesk.ts`, `worker/src/pilotSignin.ts`) | Answering the request | Only the provider's name kept from a sign-in, never a token; no model reads it; erasure and export on request (`POST /api/pilot-requests/subject`) | 12 months; a sample invoice 90 days at most |

In a production deployment (`DEPLOYMENT=production`) none of the demo's made-up people or companies exist
(`cloud/src/app.ts` `SAMPLE_ROUTES`, ASVS V14.2.2).

## Necessity and proportionality

| Question | Answer |
|---|---|
| Lawful basis | Per activity in the [record](gdpr.md#record-of-processing-activities-art-30); the (f) activities weighed in [legitimate-interest.md](legitimate-interest.md) |
| Purpose limitation | The books serve bookkeeping and payment approval only; no analytics, no profiling except the counts of how a person normally acts (row 15), for security, no sale or sharing beyond the listed subprocessors |
| Minimisation | Network addresses cut to their network; Purser asks for no card number and shows only the last four digits of its agents' cards (a supplier's document is stored and read as it was sent, with whatever is printed on it); a supplier's bank account shown by its last four where the full number is not needed; the audit log names an inbox sender by domain; an approval alert carries nothing that approves |
| Accuracy | A supplier's bank details change only through the payee-change procedure (a check outside the system and the CFO's approval) |
| Storage limitation | Personal data around the books minimised at once on erasure or offboarding; after a company leaves, its books deleted 30 days after its export, or archived seven years only on its instruction ([retention](../privacy/retention.md)) |
| Rights | Access, export, rectification, erasure as routes, a person's own copy without asking an owner (`GET /v1/me/data`), and the pilot request's export and erasure ([gdpr.md](gdpr.md#data-subjects-rights), [data-subject-requests.md](../privacy/data-subject-requests.md)) |
| Processors | The [register](third-parties.md); no agreement signed with any yet |

## Risks and measures

Likelihood and severity: low, medium, high, as the maintainer judges them for real data at the scale of a few pilot
companies.

| # | Risk to people | Likelihood | Severity | Measures in place | Residual |
|---|---|---|---|---|---|
| 1 | **One company sees another's data** (a query without its tenant scope) | Low | High | Cloudflare's rate limit per address before any read (since 5 Dec); Every table carries `tenant_id`; `TenantDb` scopes every read and write; offboarding and purge tests hold another company's rows and objects byte for byte | Low |
| 2 | **An approval forged or replayed** (a person "approves" what they did not see) | Low | High | Passkey signature over the hash of the exact terms; counters; step-up for sensitive changes; no biometric leaves the device | Low |
| 3 | **An alert reaches the wrong person or leaks a payment's details** (a mistyped number, a shared channel) | Medium | Medium | Only owners set targets, after a passkey check; targets sealed at rest and masked in the API; the message holds amount, payee and link, nothing that approves; a removed target is told | Medium |
| 4 | **Personal data in the United States on a safeguard that no lawyer has read** (Anthropic, Resend, Twilio) | High (it happens on every use) | Medium | Minimisation before sending; Ask Purser tells the visitor; no invoice of a company's own comes in before its signed agreement is recorded, or, since 29 December 2026 and for an upload of a test company only, before one of its owners ticked that Purser and Claude may read it ([agreement-gate.md](../pilot/agreement-gate.md#the-second-door-a-tick-at-the-upload)): that tick names the services and is no agreement under Art. 28; from then on Claude reads the invoices of a pilot and the trial unless the company switches it off (in a pilot company the owner or the CFO does) | **High until the owner confirms the terms and a lawyer has read the [draft assessment](templates/tia-anthropic.md)** |
| 5 | **A person's data on the public chain for good** | Low | High | The [invariant below](#the-public-chain): addresses of companies and agents only; never a name or contact | Low for addresses Purser creates; medium for a counterparty's own |
| 6 | **Books kept longer than needed** after a company leaves | Low (since 30 Nov) | Medium | 30-day grace period, then deletion; the archive only on the company's recorded instruction | Low |
| 7 | **The platform account is compromised** (the Cloudflare account, the admin token) | Low | High | Owner accounts on passkeys only, checked where an API allows it ([owner-accounts.md](../security/owner-accounts.md)); the security configuration's integrity manifest ([config-integrity.json](../security/config-integrity.json)); Sealed secrets need the Worker's key too; the admin token kept only as its SHA-256; owner recovery needs two platform admins; break-glass in [backup-and-restore.md](../ops/backup-and-restore.md#break-glass) | Medium: one administrator today |
| 8 | **A person relies on wrong AI output** (Ask Purser, an invoice review) | Medium | Low | Advisory only; a person approves every payment above the limit; AI text marked as AI-generated ([ai-act-classification.md](ai-act-classification.md#transparency-art-50)); no decision about a person by a model | Low |
| 9 | **A breach is not told in time** (one person, no deputy) | Medium | Medium | Each affected company told within 48 hours ([incident-response.md](incident-response.md#personal-data-breaches)); the [breach register](breach-register.md) | Medium until a deputy exists |
| 10 | **Staff feel monitored** (approval records, sign-in logs) | Low | Low | Records only what approval and security need; the company's own people see them; no behavioural analysis | Low |

## Update of 21 December 2026: today's flows

What changed since version 0.2, and what it does to the risks above.

| Flow | What it does | Effect on the risks | New measure |
|---|---|---|---|
| **AI agents on invoices** (Reader, Checker, Coder, Payer under `src/ap/`; Claude reads the invoice) | A model reads a supplier's invoice text, which can name a sole trader and carry bank details; it proposes, code checks, the CFO signs above the limit | Risk 4 (the US transfer) and risk 8 (wrong output) unchanged in kind; a misread payee is caught by the payee-change hold and the CFO's signature over the exact terms (the money path, [assurance.md](../assurance.md)) | None new: the measures of risks 4 and 8 and the money path's seven invariants hold; [ai-impact-assessment.md](ai-impact-assessment.md) |
| **Claude through Cloudflare AI Gateway** (where the owner routes it; logging and cache off as the register records) | The same text passes Cloudflare on its way to Anthropic | Adds no new store (logging off) but one more party in the path; risk 4 unchanged | Keep the gateway's logging off; record its settings in the register. Counsel: open: name it in the DPA's Annex III |
| **Sign-in to the pilot form** (GitHub, Google, Microsoft) | The provider sends the person's name and verified e-mail; signing in sends the request at once | New risk 11 below | The line under the buttons says it sends; only the provider's name kept; tokens dropped; two ten-minute cookies |
| **Invocation logs off in every Worker** | No full URL, header or visitor location kept at Cloudflare | Lowers the risk of a log leak (an OAuth code in a URL; a visitor's location) | `test/workers-observability.test.ts` |
| **Rights in product** | A person's own copy and name correction in Purser Cloud; a pilot request's export and erasure | Lowers the risk that a right is answered late or not at all | `test/cloud-subject-rights.test.ts`, `test/pilot-subject-rights.test.ts` |
| **Workers AI on pilot requests** | Removed on 15 December 2026 the day it ran, with its table | No model reads a pilot request: no Art. 22 question | `test/pilot-no-ai.test.ts` |

| # | Risk to people | Likelihood | Severity | Measures in place | Residual |
|---|---|---|---|---|---|
| 11 | **A request sent that the person did not mean to send** (signing in sends it at once) | Low | Low | Said under the buttons before the click; only name and e-mail go; erasure on request at once | Low |
| 12 | **A pilot notice copied to a messaging provider outside the EEA** (Telegram, WhatsApp through CallMeBot, Discord) | Medium (when the owner sets those channels) | Low (a name, a work e-mail, what the person wrote) | Only the channels the owner sets; the notice holds nothing more than the request | Medium until each provider's terms are recorded or one EU channel is kept ([transfers.md](transfers.md#transfer-impact-notes-per-recipient)) |

## The public chain

Agent payments run on Alta's public testnet. What is written there is copied to every node and cannot be erased, and
no Chapter V mechanism can cover it ([transfers.md](transfers.md)). The rule, in the code since 30 November
([src/compliance/publicChain.ts](../../src/compliance/publicChain.ts), held by `test/compliance-public-chain.test.ts`):

- **An on-chain address Purser creates or registers belongs to a company or to one of its AI agents, never to a natural
  person.** Every role the ledger allows for such an address (`metal_accounts`) is classed as a company's; the agents'
  addresses are their credentials under a mandate. A new role fails the test until it is classed, and none may be a
  person's.
- **Purser writes addresses, amounts and hashes there, never** a person's name, an e-mail address, a phone number,
  bank details or an invoice's text.
- **What Purser cannot control:** a counterparty that is a sole trader may pay or be paid from its own address, which
  could then be linked to a natural person by someone who knows it. Purser does not add anything that makes that link.
  Before real money on a public chain, the owner and the adviser decide whether sole traders are kept off on-chain
  payment altogether.

## Action plan

| Action | Owner | Before |
|---|---|---|
| Confirm which terms Purser's accounts with Anthropic, Resend and Twilio are under, and have a lawyer read the [draft assessment for Anthropic](templates/tia-anthropic.md), or switch them off for real data | The owner, with an adviser | Any real company's data |
| Have this DPIA and the [legitimate-interest assessments](legitimate-interest.md) reviewed | The owner, with a privacy adviser | Any real company's data |
| Name a deputy for incidents and breaches, or set a breach notice period one person can keep | The owner | Signing the first DPA |
| Decide whether sole traders may take part in on-chain payments | The owner, with an adviser | Real money on a public chain |
| Confirm the plan's Workers Logs period in the dashboard (the documented maximum is 7 days) and that no `request.cf` field appears on a log line after the deploy | The owner | Any real company's data |
| Record Axiom (the security log's sink) in the register, or leave `LOG_SINK_URL` unset | The owner | Setting the sink |
| Keep one EU channel for pilot notices, or record Telegram's, CallMeBot's and Discord's terms | The owner | The next pilot request with real data |
| Sign a DPA with each company, and with each subprocessor | The owner | Any real company's data |

## Consultation and sign-off

No data protection officer is appointed and no data subject was consulted. Prior consultation of the Autoriteit
Persoonsgegevens (Art. 36) is needed if a high residual risk remains: risk 4 is high until the transfer
mechanism is confirmed and read by a lawyer, so **real data must not go to the United States recipients before then**, or the authority is consulted.

| Signed off by | Role | Date |
|---|---|---|
| *not yet* | | |

## See also

- [gdpr.md](gdpr.md): the record of processing and the DPIA for the agents.
- [ai-impact-assessment.md](ai-impact-assessment.md): the AI impact assessment.
- [legitimate-interest.md](legitimate-interest.md), [transfers.md](transfers.md), [breach-register.md](breach-register.md).
