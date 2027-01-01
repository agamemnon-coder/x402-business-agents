# Retention and deletion

> **An engineering inventory, not legal advice.** These are the rules Purser Cloud's code applies, written down so a
> reviewer can check them. The periods follow the engineering team's reading of Dutch law and the GDPR. **The owner must
> confirm them with a qualified adviser** before Purser holds any real company's data. Test money only today.

This answers the outside audit's finding 3.4 ("no retention period or deletion procedure for ledger data and related
personal and financial information"). What is stored, where and on which legal basis is in
[data-inventory.md](data-inventory.md).

## Principles

1. **Keep the books, as they are, while the company uses Purser; then follow its choice.** A company must keep its
   bookkeeping for seven years (Article 2:10 BW, Article 52 AWR): that is the company's duty, as controller. Purser
   Cloud keeps a company's books unchanged while it uses Purser. When it leaves, it takes its export, and Purser deletes
   its books whole **30 days** later (the grace period), unless the company instructs Purser to archive them; only then
   does Purser keep them, until 31 December of the seventh year after their last record. (30 November, compliance
   review: before, Purser kept every departed company's books those seven years on its own authority.)
2. **Never rewrite audit evidence.** The audit log and the ledger are hash chains: each row's hash covers the one before.
   They are kept unchanged or deleted whole, never edited, so the chains still verify after any minimisation.
3. **Minimise the personal data around the books at once.** Names, e-mail addresses, phone numbers, passkeys, sessions
   and sign-in links are not bookkeeping. When a person is erased or a company is offboarded they are removed or replaced
   by a pseudonym straight away, not after seven years.
4. **Expire what is short-lived on a schedule.** Sessions, challenges, recovery requests, export links and exports expire
   on their own; the daily job deletes them.
5. **Touch one company only.** Every deletion is scoped by the company's id; tests hold that another company's rows and
   documents are left as they were.

## Rules per category

| Category | Examples | Kept for | Then |
|---|---|---|---|
| Statutory bookkeeping | Invoices and their documents and e-mails, suppliers with their bank details, payments, transactions, the ledger, the audit log, pushes to bookkeeping packages, the Airwallex account record | While the company uses Purser. After it leaves: 30 days after its export (the grace period); or, on the company's recorded instruction to archive, until 31 December of the seventh year after its last record | Purged whole by the daily job (`purgeExpired`), documents and the company's engine included |
| E-mail to the invoice address that was no invoice ([cloud/src/mailEnds.ts](../../cloud/src/mailEnds.ts)). It works only once a person can say so in Purser Cloud: the job looks for the columns that answer is kept in (migration 0054) and does nothing without them, so until then every such e-mail stays, a refused one too; Records leaves this row out until then | The stored message of a mail a person of the company called "not an invoice" | 30 days (or the 14 or 7 the company chose on its Security settings page, `cloud/src/securityChoices.ts`) after they said so | The message is deleted by the daily job, also when Purser refused the mail and the company's engine says that no document in its books came from it; never under a legal hold; the row stays (time, size, SHA-256). Not deleted: a mail with a filed invoice, one Purser refused in the end ("not filed after 5 attempts", or over the monthly number) after an earlier try had filed one of its files, one brought in by hand, one still on its way, one filed before the invoices of a mail were counted (done, `filed` empty), one a reset of the test company set aside, and one nobody looked at (its owners are asked once, after the same days). The backups keep a deleted message up to 30 days, the copy outside Cloudflare, once on, longer |
| People's identity and contact | Names, e-mail addresses, linked sign-in accounts | While the person has access | On erasure or offboarding: name replaced by a pseudonym, e-mail and links removed at once. The row (an id and a role) stays until the purge, so the records that name the id still read |
| Authentication | Passkeys, sessions, invites, keys | While the person or key is in use | Passkeys removed and keys revoked on erasure or offboarding; sessions deleted a day after expiry, on the person's erasure and at offboarding |
| Message targets | The webhook, alert phone numbers and e-mail addresses, Slack and Teams hooks (sealed at rest, [data-inventory.md](data-inventory.md#secrets-at-rest-in-purser-cloud)) | Until an owner removes them | An e-mail target that is an erased person's own address is deleted on that erasure; all are deleted at offboarding; the alert log keeps only a masked target, replaced by `[removed]` |
| Exports | A staged export's parts in the document store | A day | Swept by the daily job (`sweepExports`) |
| Export links | A spent download link's nonce | 15 minutes | Swept by the daily job |
| Sign-in challenges | Single-use passkey challenges | A day after expiry | Daily job |
| A question asked with Ask for the key (since 1 January 2027; [cloud/src/askKey.ts](../../cloud/src/askKey.ts)) | Who asked which colleague and when, the two digits, an amount if one was named, how it ended and what the passkey signed | 30 days; that it was asked and how it ended stays in the security log | Daily job |
| Owner recovery requests | Two platform admins' recovery of an owner | Unapproved: a day after expiry. Approved: a year | Daily job (`pruneRecoveryRequests`) |
| A pilot that ended and was not extended (since 21 December 2026) | Everything of the pilot company | Its owners are told five days before the end and at the end; the notice of the end is sent again every day until an active owner has it: the e-mail to their address was taken, or they opened the portal. A Slack channel or a WhatsApp number alone does not count, nor does the address of a deactivated owner. 14 days after it reached an owner (`CLOSE_DAYS`, [cloud/src/pilotEnd.ts](../../cloud/src/pilotEnd.ts)) Purser closes it as offboarding does: sign-ins, passkeys and keys at once. While a request of theirs to go on or to talk has no answer it is not closed; once answered it has at least 7 days more (`ANSWERED_DAYS`), and in any case it closes 60 days after the day it would have (`WAIT_DAYS`) | Books and documents after the 30 days' grace, by the daily job. Never under a legal hold. The owners' receipt then says when it was deleted; it holds nothing of the company |
| The company's security events | Who changed what in its security settings | Until the purge | Purged with the company |
| The platform's security log | Sign-in failures, refusals, admin actions (IP cut to its network) | A year; a database trigger refuses an earlier delete | Daily job (`pruneSecurityLog`) |
| Rate counters | Requests per key, person or network | A day | Daily job |
| The sealed off-site copy of the databases (`offsite-backup.yml`; not switched on yet) | Everything in Purser Cloud's D1 and the demo's, the trial's invoices included, sealed to the owner's key | **No end yet.** The aim is 30 days, by an expiry rule on the store ([owner-checklist.md](owner-checklist.md), item 21) | Nobody yet: a sealed off-site copy stays where it was put. Purser's code never deletes it |
| The owner's own sealed copy (`npm run copy:take`; [backup-and-restore.md](../ops/backup-and-restore.md#your-own-copy)) | Purser Cloud's D1 and every company's engine | Until the owner deletes it | When a company is deleted, `npm run copy:forget` destroys that company's own key: its engine then opens in no copy made since 25 December 2026, and the owner deletes the older ones it names. The copies of the database hold every company in one file; the owner deletes the ones from before that day |
| What was asked of other services after an erasure ([cloud/src/copiesElsewhere.ts](../../cloud/src/copiesElsewhere.ts)) | Per service: who asks, by which day, what came of it; ids, no name | A year after the last line of a list is done | Deleted by the daily job (`runCopiesElsewhere`) |
| Hands-on demo companies | Made-up data | 24 hours | Swept (`sweepTry`) |
| Trial companies, the pilot in 5 minutes (since 21 December 2026; [cloud/src/try/pilotFive.ts](../../cloud/src/try/pilotFive.ts)) | The invoices the visitor uploads (at most 10 PDFs) and what Purser read and decided of them, the test copies, the company name as typed, the limit chosen, a keyed hash (HMAC) of the signed-in account's id at its provider (never the e-mail), the terms version accepted, the shared report (no PDF, IBAN, supplier name, invoice number or e-mail) | 7 days, the report link included. Left after a delete: the account's keyed hash in a rate counter for up to a day (the starts per account, and how often it was continued), and the database's own backups, D1 Time Travel, for up to 30 days (Cloudflare's point-in-time recovery; not readable by any route) | Swept with the company (`sweepTry`, `wipeTryCompany`), or at once on "Delete now" (`POST /v1/pilot/delete`): the gate closes first, then the engine and every row go |
| Hands-on demo feedback | A choice and an optional note (up to 200 characters), the hour it came in; no address | 180 days, by the hour it came in | Deleted by the hourly sweep (`sweepTry`, `pruneFeedback`) |
| Pilot customers' business identity checks (since 21 December; [docs/pilot/kyb.md](../pilot/kyb.md)) | The company's name, registration number as given, country, the signatory's name, the signatory's e-mail domain (never the address) and whether it matched the company's, the sanctions screening (result, list version and SHA-256, listed names of any hit), the owner's words for a potential hit or a domain mismatch, who confirmed it and when | Until 31 December of the seventh year after the check | Deleted by the daily job (`pruneKyb`, [cloud/src/pilotKyb.ts](../../cloud/src/pilotKyb.ts)); a platform record, kept with the pilot agreement whatever happens to the company's own account |
| Signed pilot agreements, as recorded (since 22 December; [docs/pilot/agreement-gate.md](../pilot/agreement-gate.md)) | The version of the text, the day it was signed, the name and role of who signed, who recorded it and when; never the signed file | Until 31 December of the seventh year after it was recorded, and in any case as long as the company is open | Deleted by the daily job (`pruneAgreements`, [cloud/src/pilotAgreement.ts](../../cloud/src/pilotAgreement.ts)); a new record replaces the old one |
| The tick that Purser and Claude may read a company's uploaded invoices (since 29 December; [docs/pilot/agreement-gate.md](../pilot/agreement-gate.md#the-second-door-a-tick-at-the-upload)) | Who ticked it, when, the language, the version and SHA-256 of the text, when and by whom it was withdrawn | As long as Purser holds the company's data; a new tick replaces it | Deleted with the company (`purgeExpired`) |
| Sanctions lists Purser Cloud renewed itself (since 24 December; [cloud/src/sanctionsHistory.ts](../../cloud/src/sanctionsHistory.ts)) | The EU's published entries (names, list ids, types and countries of listed persons and entities), each list's SHA-256, source and dates; no company's data | Eight years after the list was fetched: past the seven years a company keeps the ledger that names it | Deleted by the daily renewal once it is over; until then a trigger refuses it |
| Pilot requests (the site's Worker, since 30 November) | Name and work e-mail address (since 10 December; before it also the company and an optional message), the time it came in, and the optional phone number, place and comment; all of it sealed at rest when `PILOT_SEAL_KEY` is set (the name and the address since 22 December) ([data-inventory.md](data-inventory.md#pilot-requests-the-sites-worker)) | 12 months | Deleted by the site Worker's hourly job (`pilotPrune`) and before every request to its desk; its duplicate keys and rate window after ten minutes, and what counts a stored request toward its sender's share of the day (a key in place of the network address, and one for its IPv6 /48) after one day |
| Pilot sample invoices (since 15 December) | The PDF a person chose to send with a pilot request (at most 2 MB) and its file name, sealed at rest when `PILOT_SEAL_KEY` is set (AES-256-GCM, a key per request) | 90 days, or as long as its request if shorter | Deleted by the same hourly job and before every request to the desk (`prune`) |
| A pilot request erased on request (21 December 2026) | The request and every row beside it: status, optional fields, sign-in provider, sample invoice, duplicate key | Until the person asks | At once, by the owner, `POST /api/pilot-requests/subject` (`erase`); the owner's e-mail copies from before 24 December 2026 and older notices by hand ([data-subject-requests.md](data-subject-requests.md)) |
| Companies on the owner's Growth desk (since 21 December) | The company, its website, the facts read there, the address the owner typed in, the messages sent ([data-inventory.md](data-inventory.md#the-growth-desk-the-sites-worker)) | 90 days when nothing was sent; 12 months after the last message | `prune` ([worker/src/growthDesk.ts](../../worker/src/growthDesk.ts)), hourly and at each look; at once with *Erase* or *They said stop* |
| The owner's records of companies (since 22 December) | A company, its people, one-line notes, a kept message when the owner ticked that, files, the next step; sealed ([data-inventory.md](data-inventory.md#the-company-desk-the-sites-worker)) | 90 days never written to; 12 months after the last contact; 12 months after a pilot request; while a pilot or contract runs, and 12 months after it ([how long](../compliance/marketing-outreach.md#how-long)) | At each look and hourly ([worker/src/crmDesk.ts](../../worker/src/crmDesk.ts)); at once with *Erase* or *They said stop*, which leaves only a sealed fingerprint |
| The do-not-contact list | The SHA-256 of an address and of the company's domain, why and the day | As long as Purser writes to companies | Kept, so that a stop is remembered (GDPR Art. 21(3)) |
| Request logs (Workers Logs, every Worker) | One line per request: method, path or route, status, time; Purser Cloud's also the network cut short (no invocation logs since 21 December 2026 for the site, 30 November for Purser Cloud) | At most 7 days (Cloudflare's documented maximum; the plan's own period to be confirmed) | Cloudflare deletes them |
| Privacy and security messages (`privacy@`, `security@`) | The sender's address and message, what was done | Proposed: until answered or closed, and a year after (R13, R16; the owner to confirm) | Deleted by the owner from the mailbox |

## Offboarding a company

A company leaves with `POST /v1/offboarding` ([cloud/src/privacy.ts](../../cloud/src/privacy.ts) `offboardTenant`). It
is the only way a company's account ends together with its personal data.

**Who may.** A signed-in owner, whose passkey was checked in the last five minutes (a sign-in or a step-up), always,
whatever the company's step-up setting. A key cannot, and neither can a CFO, an accountant or a viewer
([cloud/src/stepUp.ts](../../cloud/src/stepUp.ts)).

**Export first.** The owner makes the company's export (`POST /v1/export/staged`) and downloads it, then offboards
within its day, naming that export and typing the company's address to confirm. Without a downloaded, open export it is
refused.

**In the console.** Settings, *Close and offboard the company*, shown only to an owner signed in with their passkey
([cloud/src/offboardingView.ts](../../cloud/src/offboardingView.ts)), walks through the same steps in this order:
download the export (the console makes the staged export, fetches its manifest and every part by their signed links,
checks each part's SHA-256 and saves them as one file), type the company's address, check with the passkey (a step-up,
always), then offboard. It adds no rule of its own: what it sends is the API's request, and a refusal is shown as the API
words it. The same request works without the console.

**What happens, in one transaction:**

1. The account closes: every key is revoked, every session ends, the connected accounts' tokens are deleted, and the
   purge day is set: the end of the **30-day grace period** (`OFFBOARD_GRACE_DAYS`, `graceDay` in
   [cloud/src/privacy.ts](../../cloud/src/privacy.ts)), or, when the request carries the company's instruction to
   archive (`archive_years: 7`; in the console, the box in step 4), 31 December of the seventh year after the company's
   last record (`purgeDay`). Any other period is refused. The instruction is recorded with who gave it and when.
2. Each person's name becomes `Former member <id>` and their e-mail is removed; their passkeys, linked sign-in accounts,
   sessions, open invites and owner recovery requests are deleted. Right after this write the company's engine revokes
   each person's approval passkey: never before it, so a legal hold or a refusal changes nothing there. An engine that
   does not answer is asked again every five minutes until it has
   ([cloud/src/closing.ts](../../cloud/src/closing.ts)); the company is closed meanwhile, so nobody can sign.
3. The webhook, alert targets and chat hooks are deleted; the alert log's masked targets become `[removed]`.
4. The bookkeeping is not touched: every row of the statutory tables, the documents and the e-mails stay as they were,
   and both hash chains still verify.
5. It is recorded: a `company.offboarded` event in the company's security events, and an `access.change` row in the
   platform's security log, with the counts, the export's id, the purge day and the archive instruction (who, when,
   seven years) or none; never a name.

**Afterwards.** The export's parts stay downloadable for the rest of their day, by the links already issued. On the
day after the purge day the daily job deletes every row and document of the company and wipes its engine; a tombstone
keeps the company's address from being given to anyone else. Every table with the company's id is purged
(`TENANT_TABLES`, `LAZY_TENANT_TABLES`, `EDGE_TENANT_TABLES` and `PURGE_ACCESS_TABLES` in
[cloud/src/privacy.ts](../../cloud/src/privacy.ts); since 21 December also Sentinel Guard's records, the agents' cards and
their actions, the autopilot's digests, revoked approval keys and the key log's anchors), except the few that go by a
rule of their own, named with it in `KEPT_PAST_PURGE`: a legal hold, the business identity check's legal period, the
platform's security log and the demo's companies; the daily Airwallex spend caps, keyed by a `tenant` column, go too
(`PURGE_BY_TENANT_COLUMN`). Everything is deleted first and the company is marked purged last, in the same write as its
main tables: a failure half way leaves it unmarked, logged (`purge_company_failed`), and the next run takes it again,
while the other companies are purged all the same. `test/privacy-coverage.test.ts` reads every table the code creates,
so a new one with a company's data fails until it has its place. During the grace period nobody can sign in (the account
is closed); a company that finds a fault in its export writes to the privacy contact before the grace period ends.
There is no route yet for the platform administrator to export a closed company again; until there is, the books
are still there for the 30 days and the administrator can delay the purge by hand (an open item below).

`POST /v1/close` (closing without the minimisation above) still exists for owners and admin keys; it sets the same
30-day grace period and takes no archive instruction. Every owner is told by e-mail that it was closed, by whom, and
until when the records are there. Offboarding is the complete procedure. Whichever way a company
closes, the approval keys in its engine go right after it (`cloud/src/closing.ts`; a legal hold makes them wait), and its
engine pays nothing any more (`cloud/src/engine/closedCompany.ts`).

## Erasing one person

`POST /v1/users/{id}/erase` replaces a person's name and removes their e-mail, passkeys, linked accounts and keys at once,
and keeps the books. Since 30 November the same write also deletes the person's session rows (sign-in time, user agent
cut short, network cut to its network; before, their tokens stopped at once but the rows waited for the daily prune) and
every e-mail alert target that is the person's own address, compared without case after unsealing. The erasure's record
(`erasures.detail`) counts each; an e-mail target that cannot be opened with the cloud's key is kept, and the record
says how many. Since 24 December it also deletes their push devices' rows and the feedback they sent, takes their name out
of the labels of the API keys they made, and leaves of a change a key proposed about them only what was asked (a role,
rights), never of whom (one still waiting is refused, and every owner is told); every proposed change loses its body
after 30 days. What stays, place by place, is in [trace.md](trace.md), which a test makes
again each run. After a point-in-time restore, `npm run cloud:time-travel -- restore` names whom to erase again.
An alert target with someone else's address, or a phone number, is the company's to remove. The last
owner cannot be erased; the company is offboarded instead.

## Legal hold

When a court, a regulator or an auditor asks for a company's records to be kept, the platform operator puts them on
legal hold (`POST /v1/admin/tenants/{id}/legal-hold` with the reason; P15-017). While it holds, the retention purge
passes the company by, closed or not, and no person's data is erased (`POST /v1/users/{id}/erase` and
`POST /v1/offboarding` answer 409; the hold is checked again in the write itself, so one set at the same moment wins).
An ended pilot under a hold is not closed and keeps its approval keys. The
hold is released with `DELETE` on the same address; the purge and erasures then go on as the rules above say. The
reason names the order or request, never personal data. `test/cloud-legal-hold.test.ts`.

## What is not minimised, and why

- **The audit log and the ledger.** Rewriting a row to remove a name would break the hash chain that proves nothing was
  changed. They record actors by role, agent or id, and the runner strips secrets before it writes them. They are kept
  for the statutory period and deleted whole. Since 2 December the runner keeps an agent's own words and a person's
  own message from a new audit row beside the chain, sealed under a key of their own, and the row carries only their
  hash: `npm run audit:erase` destroys the key and the text, and the chain still verifies
  ([crypto-shredding.md](crypto-shredding.md); rows written before are unchanged). Purser Cloud has no route for it yet.
- **Supplier records.** A sole trader's name and bank details are personal data, and they are also the bookkeeping the
  law asks the company to keep. They are kept with the books until the purge day (30 days after leaving, or the seven
  years when the company instructs the archive); the public /privacy page says so.
- **The e-mails invoices came in.** Kept as the invoice as received. The owner should confirm with the adviser whether
  the e-mail itself must be kept, or only its attachment; if only the attachment, the e-mail could be deleted at
  offboarding.
- **Cloudflare's restore window.** What is deleted from the site's store (pilot requests, sample invoices, the Growth
  desk, the owner's records of companies) can be brought back by Cloudflare's point-in-time recovery "to any point in
  time in the past 30 days" ([Cloudflare's page](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api),
  read 22 December 2026). It covers the whole store, cannot be shortened per row and is not used by any code here. So a
  deleted or erased row is out of use at once and out of Cloudflare's restore after 30 days; what was sealed is sealed
  there too. After a restore, the erasures of the days since are done again before the desk is used
  ([backup-and-restore.md](../ops/backup-and-restore.md)).
- **The public blockchain.** Testnet payments between agents are on a public chain and cannot be deleted. Purser writes
  addresses, amounts and hashes there, never a name or an e-mail address. Since 30 November it is a rule in the code
  ([src/compliance/publicChain.ts](../../src/compliance/publicChain.ts), held by
  `test/compliance-public-chain.test.ts`): an on-chain address Purser creates or registers belongs to a company or to
  one of its AI agents, never to a natural person. The impact of a counterparty's own address is weighed in the
  [DPIA](../compliance/dpia-purser-cloud.md#the-public-chain).

## Open items

- The period Cloudflare's Workers Logs keep request lines is the account plan's, at most 7 days (Cloudflare's documented
  maximum, read 21 December 2026); the owner should confirm it. Since 30 November Purser Cloud's Workers, and since 21
  December 2026 the site's Worker, keep no invocation logs (full URLs, which can carry an OAuth code or an export link's
  signature, headers and the visitor's location: [data-inventory.md](data-inventory.md#purser-cloud-logs)); those kept
  before stay until that period ends.
- The 180 days for the demo's feedback (closed 30 November; it had no automatic deletion) are the engineering team's
  choice, to be confirmed with the adviser like the other periods.
- The 12 months for a pilot request (30 November) are the owner's decision, to be confirmed with the adviser too.
- The 30-day grace period after leaving (30 November, compliance review) is the engineering team's proposal, to be
  confirmed with the adviser; so is what the archive instruction covers (the books whole, as they are). There is no
  route to export a closed company again, or to keep its books longer than the grace period when it forgot to
  instruct the archive: the owner decides whether to add one (the platform administrator can change `purge_after` by
  hand meanwhile). Companies closed before 30 November keep the purge day set then (seven years); the owner decides
  whether to ask them.
- Data processing agreements and transfer mechanisms for the subprocessors
  ([data-inventory.md](data-inventory.md#subprocessors-the-code-calls)) are for the owner and the adviser: the list of
  what only the owner can do is [owner-checklist.md](owner-checklist.md).

## Tests

- [test/console-offboarding.test.ts](../../test/console-offboarding.test.ts): the console's screen shows only to an owner's
  passkey session, opens its steps in the API's order, shows the API's refusal as it comes, and downloads the export
  against the API.
- [test/company-closing.test.ts](../../test/company-closing.test.ts): under a hold, after an extension and for a company
  that is no pilot any more nothing closes and no approval key is dropped; a failed engine is asked again; no pilot is
  closed before someone was told.
- [test/pilot-waits.test.ts](../../test/pilot-waits.test.ts): a pilot whose request nobody answered is not closed and
  loses nothing, also when it asks at the moment of the close; at the upper limit it is closed.
- [test/cloud-offboarding.test.ts](../../test/cloud-offboarding.test.ts): only a signed-in owner with a fresh passkey
  offboards, and only after a downloaded export; offboarding one company leaves another's rows and R2 objects exactly
  as they were; the bookkeeping and its documents are kept byte for byte and both hash chains still verify; the purge
  comes only after the retention day; expired recovery requests are pruned.
- [test/cloud-retention.test.ts](../../test/cloud-retention.test.ts): erasure keeps the books; a closed company is purged
  only after its 30-day grace period, and no other company; an archive instruction keeps the books seven years and is
  recorded (test/cloud-offboarding.test.ts).
- [test/cloud-mail-privacy.test.ts](../../test/cloud-mail-privacy.test.ts): erasure deletes the person's session rows
  and the e-mail alert targets that are their address (another person's are kept), and records both counts.
- [test/cloud-try-extras.test.ts](../../test/cloud-try-extras.test.ts): the demo's feedback is kept 180 days by its
  hour, then the sweep deletes it.
- [test/cloud-sealed-fields.test.ts](../../test/cloud-sealed-fields.test.ts): the webhook secret, alert targets and chat
  hooks are sealed at rest, masked by the API, sent to the real target; older plain rows are sealed by the daily job
  without losing or overwriting a value; without the key nothing new is stored.
- [test/cloud-worker-entry.test.ts](../../test/cloud-worker-entry.test.ts): the daily job runs every prune.
- [test/pilot-subject-rights.test.ts](../../test/pilot-subject-rights.test.ts): the owner exports or erases one person's
  pilot requests by address or reference, never another person's; a wrong key is refused; the address never in a log.
- [test/cloud-subject-rights.test.ts](../../test/cloud-subject-rights.test.ts): a person's own copy and name correction;
  an owner's correction of a name or e-mail; never another company's person, an erased person or under a legal hold.
- [test/privacy-coverage.test.ts](../../test/privacy-coverage.test.ts): every Purser Cloud table with a company's id is
  purged with it or kept by a named rule; every Restricted one is in the export or says why not; every one with a
  person's column is handled by an erasure or says why not; the pilot desk's tables are erased on a request and pruned;
  and the page's pilot periods are the code's (`PILOT_RETENTION_DAYS`, `PILOT_INVOICE_KEEP_DAYS`).
- [test/pilot-seal.test.ts](../../test/pilot-seal.test.ts): with `PILOT_SEAL_KEY` set, the pilot desk stores no sample
  invoice or optional field in the clear, and a rotation loses nothing; without it, nothing is rewritten and /inbox says so; a changed bit, a value moved to another request or column, or a changed SHA-256 is refused, never served.
- [test/pilot-request.test.ts](../../test/pilot-request.test.ts): a pilot request keeps only its two fields (name, work
  e-mail) and the time, refuses any other, is deleted after 12 months (by the hourly job and before any read), and
  only the relay's token reads it.
