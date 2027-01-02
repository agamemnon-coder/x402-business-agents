# Data inventory: personal and financial data

> **An engineering inventory, not legal advice.** It lists what the code stores, where, why, for how long and how it is
> deleted, as read from the code on 20 November 2026 and updated on 30 November. The legal bases and retention periods below are the engineering
> team's reading. **The owner must confirm them with a qualified adviser** (a Dutch tax adviser or lawyer, and a privacy
> professional) before Purser holds any real company's data. Purser runs on test money only today.

The owner is in the Netherlands, so the GDPR (AVG) applies. A company must keep its bookkeeping for **seven years** under
Dutch law (Article 2:10 of the Civil Code, BW, and Article 52 of the General Taxes Act, AWR); that is the company's
duty. Since 30 November (compliance review) Purser Cloud no longer keeps a departed company's books for those years on
its own authority: when the company leaves it takes its export, and the books are purged after a **30-day grace
period** (`graceDay` in [cloud/src/privacy.ts](../../cloud/src/privacy.ts)), unless the company instructs Purser to
archive them, recorded; only then are they kept until 31 December of the seventh year after their last record
(`purgeDay`). Some records have longer periods (for example, ten years for records about immovable property under the
VAT rules); the owner must confirm with the adviser whether an archive instruction should allow for them.

The rules per category, and how offboarding a company applies them, are in [retention.md](retention.md).

## Roles

- **A company using Purser Cloud** is the controller of its own bookkeeping: its suppliers, their contacts and bank
  details, its invoices and payments, and the people it adds.
- **Purser (the operator of Purser Cloud)** processes that data for the company, so it is the company's processor. For
  its own security and abuse controls (the security log, rate limits, the sign-in records), Purser may be a controller.
  Since 30 November the record of processing says per activity who decides: Purser is controller of the public website,
  the demo, Ask Purser, pilot requests, privacy requests and the platform's security log (R6, R8, R10 to R13 in
  [gdpr.md](../compliance/gdpr.md#purser-as-controller-art-301-and-art-13)), and /privacy gives the Art. 13 notice for them.
  The owner must confirm this split with the adviser and sign a data processing agreement (a *verwerkersovereenkomst*)
  with each company before any real data comes in.
- **The runner** (`src/`) is software a company runs itself. Its ledger file stays with the company, which is the
  controller and decides its retention. Purser receives what the runner pushes to Purser Cloud.

## Legal bases (GDPR Article 6(1))

| Key | Basis | Used for |
|---|---|---|
| **(b)** | Contract | Running the account: the people of a company, their sign-in, their sessions, the company's messages; and steps taken at a person's request before a contract: answering a pilot request ([below](#pilot-requests-the-sites-worker)) |
| **(c)** | Legal obligation | Bookkeeping kept seven years (BW 2:10, AWR 52); the company's obligation, which Purser carries out for it while the company uses Purser, and after it leaves only on its recorded instruction to archive |
| **(f)** | Legitimate interest | Security and abuse controls: the security log, rate limits, failed sign-ins, tamper alarms |

## Purser Cloud: the database (D1)

One database for every company. Each company's row carries `tenant_id`, and every query is scoped by it
([cloud/src/tenant.ts](../../cloud/src/tenant.ts)). The schema is in [cloud/migrations/](../../cloud/migrations/). Some
tables are also made by their module on first use.

### People and access

| Table | What it holds | Category | Purpose and basis | Retention | How it is deleted |
|---|---|---|---|---|---|
| `tenants` | Company name, address (slug), language, when it closed, its purge day | Company data (personal data when the company is a sole trader) | Contract (b) | Until the purge; a tombstone (`[purged]`) stays so the address is never reused | `purgeExpired` renames it |
| `pilot_kyb`, `pilot_agreement`, `pilot_agreement_texts`, `pilot_agreement_withdrawals` | The business identity check of a pilot company (21 Dec; [docs/pilot/kyb.md](../pilot/kyb.md)) and the agreement it signed (22 Dec; [docs/pilot/agreement-gate.md](../pilot/agreement-gate.md)): the version and language of the text, a hash of each text accepted with it, the day, the name and role of who signed, who recorded it, when and by whom it was withdrawn; never the signed file | Personal: identity of the signatory | Contract (b); the sanctions screening: legal obligation (c) | Until 31 December of the seventh year; the agreement also as long as the company is open | Daily job (`pruneKyb`, `pruneAgreements`); both stay past the purge for that period |
| `own_read_consents` | That an owner of a test company ticked that Purser and Claude may read the invoices it uploads (29 Dec; [docs/pilot/agreement-gate.md](../pilot/agreement-gate.md#the-second-door-a-tick-at-the-upload)): who, when, the language, the version and SHA-256 of the text, when and by whom it was withdrawn; no word of an invoice | Personal: who gave it | Contract (b): steps before the pilot agreement, at the company's request | As long as Purser holds the company's data; a new tick replaces it | The company's purge (`purgeExpired`) |
| `pilot_leak_contacts` | Whom Purser calls at a company when its data may have leaked (24 Dec; [docs/pilot/agreement-gate.md](../pilot/agreement-gate.md)): a name, an e-mail address and a phone number the company gave | Personal: contact | Contract (b): the data processing agreement promises to tell the company | As long as Purser holds the company's data; a new record replaces it | The company's purge (`purgeExpired`) |
| `subprocessor_agreements` | Purser's own agreement with each subprocessor the data processing agreement names (24 Dec; [docs/pilot/agreement-gate.md](../pilot/agreement-gate.md)): who, which document, its date, who read it for Purser | Personal: the name of who read it for Purser | Legal obligation (c), Art. 28(4) GDPR | As long as Purser Cloud runs; a new record replaces it | None: Purser's own record |
| `users` | Name, e-mail, role, language | Personal: identity, contact | Contract (b) | While the account is active | Erasure (`eraseUser`) or offboarding (`offboardTenant`): name made a pseudonym, e-mail removed at once; row deleted at the purge |
| `credentials` | Passkey public keys and counters | Personal: authentication | Contract (b) | While the person has access | Deleted on erasure, passkey removal and offboarding |
| `identity_links` | Google, Microsoft, GitHub or Apple subject, e-mail and account name (GitHub's @name) | Personal: identity, contact | Contract (b) | While linked | Deleted on unlinking, erasure and offboarding |
| `sessions` | Sign-in time, expiry, user agent (cut short), network (IP cut to its network) | Personal: online identifiers | Contract (b), security (f) | Until a day after expiry | Daily job `pruneSessions`; the person's rows deleted on erasure (since 30 November, in the erasure's write); deleted at offboarding and the purge |
| `challenges` | Single-use passkey challenges | Technical | Contract (b) | A day after expiry | Daily job (`purgeExpired`'s housekeeping); deleted at offboarding |
| `enrolments` | Invites: who, when, a hash of the secret | Personal: account management | Contract (b) | Until used or cancelled; row until the purge | Cancelled at erasure and offboarding; deleted at the purge |
| `api_keys` | Key name, scopes, hash of the secret, who made it | Personal (who made it) | Contract (b) | Revoked keys stay as a record until the purge | Revoked at erasure and offboarding; deleted at the purge |
| `recovery_requests` | Owner recovery by two platform admins: the owner's id, the admins' key ids, the check made | Personal (ids), security | Security (f) | Unapproved: a day after expiry. Approved: a year | Daily job `pruneRecoveryRequests`; deleted at offboarding and the purge |
| `oauth_states`, `oidc_states`, `oauth_codes`, `oauth_consents` | Short-lived sign-in and connection states (ids, hashes; a sign-in with an account is kept nowhere until it finishes) | Technical | Contract (b) | Minutes | Deleted when used, or when expired on the next use, and at the latest by the daily job ([cloud/src/spentStates.ts](../../cloud/src/spentStates.ts), 24 December 2026); the company's OAuth and OIDC states also at closing and offboarding |
| `oauth_connections`, `books_connections` | The company's connected accounts (tokens sealed, encrypted) | Credentials | Contract (b) | While connected | Deleted at disconnection, closing and offboarding |
| `oauth_revocations` | A connection the company ended in Purser and whose provider has not confirmed it: which one, the account there, since when, how often it was asked, and the token that asks (sealed for this one use; nothing else reads it) | Credentials | Contract (b) | The token: until the provider confirms, 7 days at most. The line without it: 90 days | The cron ([cloud/src/connectEnd.ts](../../cloud/src/connectEnd.ts)); deleted at connecting again and the purge. Closing and offboarding make one for each connected account whose provider can be asked, and ask it |

### Bookkeeping (statutory)

Kept as they are until the purge day (while the company uses Purser: no purge day; after it leaves: 30 days after its
export, or the archive's day on its recorded instruction); offboarding never changes them. `audit_rows` and `ledger_entries` are hash
chains: a changed byte would break the chain, so they are kept or deleted whole, never rewritten.

| Table / store | What it holds | Category | Purpose and basis | Retention | How it is deleted |
|---|---|---|---|---|---|
| `vendors` (+ `object_history`) | Suppliers: name, bank details (IBAN, BIC), address, contacts; each earlier version | Financial; personal for sole traders and contacts | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` |
| `books_set_aside`, `books_repairs` | Rows a sync key wrote into a company's books that its engine never did, as they stood, set aside by the platform's repair; who repaired, why and how many rows (24 Dec 2026) | Financial; may name a supplier | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` |
| `invoices`, `payments`, `transactions` | Invoices, payments and the transactions register | Financial | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` |
| `ledger_entries`, `ledger_lines` | The general ledger (hash-chained) | Financial | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` |
| `audit_rows` | The runner's audit log (hash-chained): who did what, by role or agent | Financial audit evidence | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` |
| `documents` + R2 `t/<company>/docs/<sha256>` | Invoice PDFs and other documents, by their SHA-256 | Financial; may hold personal data | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` deletes the objects |
| `inbound_mail` + R2 `t/<company>/mail/<sha256>.eml` | E-mails sent to the company's invoice address: sender address, names, the attachment. The table holds counts and codes of what was not filed, and who closed the mail; the sender, the subject and the links are read from the encrypted message when a person opens it | Financial; personal (sender) | Legal obligation (c): the invoice as received | With the books: the purge day (below), a refused one too; the message of one a person called "not an invoice" 30 days after they said so ([retention.md](retention.md)) | `purgeExpired`, `runMailEnds` |
| R2 `t/<company>/vault/` | The company engine's document vault | Financial | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` deletes the prefix |
| `books_pushes` | Which invoice went to which bookkeeping package, and to which organisation in it | Financial | Legal obligation (c) | With the books: the purge day (below) | `purgeExpired` |
| `awx_accounts` | The company's Airwallex account: business name, country, who consented and when | Financial; personal (who consented) | Contract (b), legal obligation (c) | With the books: the purge day (below) | `purgeExpired` |
| `erasures` | A record of each erasure: whose id, when, by whom | Accountability | Legal obligation (c) (GDPR Article 5(2)) | Until the purge | `purgeExpired` |

### Messages, exports and security

| Table / store | What it holds | Category | Purpose and basis | Retention | How it is deleted |
|---|---|---|---|---|---|
| `webhooks` | The company's webhook URL and its signing secret (the secret sealed, see [Secrets at rest](#secrets-at-rest-in-purser-cloud)) | Contact, credential | Contract (b) | Until removed | Removed by an owner; deleted at offboarding |
| `alert_targets` | Phone numbers, e-mail addresses, Slack or Teams URLs and ntfy topic URLs for approval alerts (sealed) | Personal: contact; a URL is a credential | Contract (b) | Until removed | Removed by an owner; an e-mail target that is an erased person's own address deleted on erasure (since 30 November); deleted at offboarding |
| `alert_deliveries` | Each alert sent: masked target, status | Personal (masked) | Contract (b) | Until the purge | Mask replaced by `[removed]` at offboarding; deleted at the purge |
| `evidence_sinks` | The company's own storage bucket for its security events: its address, the access key id, and the secret key and signing secret (both sealed) | Contact, credential | Contract (b) | Until removed | Removed by an owner; deleted at offboarding |
| `chat_hooks` | Slack and Teams incoming-webhook URLs (sealed) | Contact, credential | Contract (b) | Until removed | Removed by an owner; deleted at offboarding |
| `headless_push_subs` | The devices of the CFO and the owners that get "a payment waits": the push service's address and its keys (sealed) | Personal: a device; credential | Contract (b) | Until removed | Removed by the person; deleted when the person is erased and when the company closes (since 22 December) |
| `headless_channel_links`, `headless_email_senders` | The company's Slack workspace or Teams team (its id, who linked it); who may mail it a payment ask (a hash and a masked address) | Contact | Contract (b) | Until removed | Removed by an owner; the links deleted when the company closes, both at offboarding (since 22 December) |
| `exports` + R2 `exports/<company>/<export>/` | Staged exports: everything the company holds, in parts | Everything above | Contract (b) (data portability, GDPR Article 20) | A day | `sweepExports` (daily, and before each new export) |
| `export_links_used` | Spent download links (a nonce) | Technical | Security (f) | 15 minutes | `sweepExports` |
| `security_events` | The company's own security events: who (an id), what, when | Security | Security (f) | Until the purge | `purgeExpired` |
| `security_log` | The platform's security log: kind, company id, actor id, network (IP cut to its network), route, status; the country of a sign-in and, since 24 Dec, of a read or export by an API key; since 31 Dec 2026 what a signature was for, a mark made from a supplier's name (never the name, but who knows the company's id can check a guessed name against it), and the role of a person who was taken out | Personal: online identifiers | Security (f) | A year; a database trigger refuses an earlier delete | `pruneSecurityLog` (daily) |
| `guard_baselines` | How each person, API key and agent of the company normally acts: an id, and counts of days per hour, kind of act and country, with the class of the highest amount (since 25 Dec; `src/guard/behaviour.ts`). No single act, time, address or amount; never sent to a model | Personal: online identifiers, a person's habits | Security (f) | Counted over 56 days and written over every day | Made anew daily (`baselinesOf`); deleted with the person's erasure, after 56 quiet days (`pruneBaselines`) and with the company (`purgeExpired`) |
| `agent_models_seen` | The models each agent was seen running per kind of task: company id, agent, task, model id, since when | Technical | Accountability (f) | Until the purge | `purgeExpired` |
| `monthly_digests` | The monthly digest kept for the owners: company id, month, the digest (what was paid and who signed, what was held, limit and supplier changes, exports), its SHA-256, whether it was mailed | Business | Accountability (f) | Until the purge | `purgeExpired` |
| `digest_settings` | Whether the monthly digest's e-mail is on, who changed it and when | Technical | Accountability (f) | Until the purge | `purgeExpired` |
| `security_findings` | Standing integrity findings: company id, kind, a SHA-256 of the details that name it, when first and last seen, how often | Technical | Security (f) | Until the purge, or a year after it was last found | `purgeExpired`, `pruneSecurityLog` (daily) |
| `alarm_pushes` | Per loud alarm rule: when a push to the platform owner is due and when the last one went | None | Security (f) | One row per rule, overwritten | Not needed: no company or person is in it |
| `alarm_watch` | Per loud alarm that went out: since when, how often it came back unseen, and which named platform admin saw it when | The admin's name (seen_by) | Security (f) | One row per alarm | Not needed: only the platform's own admins are in it |
| `filed_payouts` | The files made for the company's own bank, kept so a restored engine never pays a bill twice: company id, request id, the bill's id, the terms' SHA-256, when written and when made. No account number, no amount | Technical | Contract (b) | Until the purge | `purgeExpired`; in the company's export |
| `engine_key_prints` | A fingerprint of the key in the company's engine that its payment ids are made with, kept so an engine that comes back with another key pays nothing: company id, a SHA-256, when. Never the key | Technical | Security (f) | Until the purge | `purgeExpired` |
| `payment_stops` | Each stop of all payments, kept so a restored engine stands stopped: company id, the stop's id, who stopped (an id, no name), when, and when it was lifted | Security | Security (f) | Until the purge | `purgeExpired`; in the company's export |
| `self_pay_runs` | For each invoice that came in while the CFO's rule for paying by itself was on (1 Jan 2027; [cloud/src/selfPayRun.ts](../../cloud/src/selfPayRun.ts)): its id and the document's SHA-256, when, the amount, whether it was paid or why it waits (one word), the payment's id. No name, no account, no word of the invoice | Technical | Contract (b) | Until the purge | `purgeExpired`; in the company's export |
| `self_pay_kept` | One hash of what that rule stands on, kept so a restored engine never brings an older rule back: company id, the hash, when | Security | Security (f) | Until the purge | `purgeExpired`; in the company's export |
| `approvals_ended` | Each signed payment that was taken back, kept so a restored engine does not run it again: company id, the SHA-256 of its terms, when. And each bill a person said no to, as the SHA-256 of its number. No name, no amount | Technical | Contract (b) | Until the purge | `purgeExpired`; in the company's export |
| `announced_told` | Which announced change the company was told of, when, and which owners have the e-mail: company id, the change's id, two times, the owners' ids | Business | Legal duty and the agreement (c, b) | Until the purge | `purgeExpired` |
| `mail_ends` | An e-mail that is no bookkeeping: company id, the mail's id, when the owners were asked, when its message was deleted | Business | Data kept no longer than needed (Art. 5(1)(e)) | Until the purge | `purgeExpired` |
| `incident_entries` | The company's own record of data breaches (Art. 33(5)): company id, who wrote each line (an id), when the company knew, rough numbers, kinds of data and people, the decision and its time, Purser's incident id where Purser told it; the words themselves sealed. The page asks for no names | Business | Legal duty of the company (c) | Until the purge | `purgeExpired`; in the company's export |
| `rate_hits` | Request counters per key, person or network; the e-mails of a day per company and per address, and a mark per notice sent (each address only as a hash) | Online identifiers | Security (f) | A day; the mark of a sent notice 31 days; a test company's own limits until it is wiped | `purgeExpired`'s housekeeping |
| `push_log`, `runner_health` | Pushes from the runner and its health reports | Technical | Contract (b) | Until the purge | `purgeExpired` |
| `authority_maps` | The runner's authority map as last pushed: per agent what it may pay and what needs the CFO (agent names, limits, payee kinds; an outside agent's display name) | Financial summary | Contract (b) | Until the purge | `purgeExpired` |
| `compliance_summaries` | The runner's compliance evidence in short as last pushed: counts per framework and per control for the last 30 days, and the control map's gaps (no audit row, subject or payload; no personal data) | Technical | Contract (b) | Until the purge | `purgeExpired` |
| `money_loops` | The runner's money loop in short as last pushed: cash per currency against the CFO's floors, the 13-week forecast, the FX exposure and the conversions filed for the CFO's passkey, the receivables by invoice number and amount, payment ids, payment references and the reminder steps (no customer, contact or payer name; no reminder text) | Financial summary | Contract (b) | Until the purge | `purgeExpired` |
| `storage_use` | The company's stored bytes and files | Technical | Contract (b) | Until the purge | `purgeExpired` |
| `supplier_list`, `shadow_marks` | The pilot's own record of the company (12 Dec): its supplier list (names, country, an account's last four and token, never a full IBAN or its hash ([below](#accounts-as-tokens-in-the-clouds-database)); who imported it, an id) and what it did with each invoice in its own process (marks, its payments file: invoice numbers, amounts, the day paid; who, an id) | Financial; personal where a supplier is a sole trader | Contract (b) | Until the purge | In the export; restored with the company; deleted at the purge, the demo's reset and the hands-on sweep |
| `agent_passports`, `agent_spend_nonces`, `agent_spend_days`, `agent_spend_months`, `agent_spend_asks` | An agent's passport (the CFO's spending limits for one agent: the CFO's name and passkey id, public keys, signatures; who issued it, an id) and Purser's spend counter for it (amounts in integer cents, when) (12 Dec) | Financial; personal (the CFO's name) | Contract (b) | Until the purge | In the export; not restored into another company; deleted at the purge |
| `pilot_program`, `pilot_releases`, `claude_reads`, `sandbox_generated`, `company_claude`, `pilot_window` | The pilot programme (12 Dec): its pace and who started it (an id), whether the company turned Claude off and who did (17 Dec), each practice invoice released (made-up suppliers and amounts), Claude's reads per document hash and their time, the invoices the sandbox tools generated | Technical; an id | Contract (b) | Until the purge | In the export; not restored into another company (a pilot's practice record does not carry over); deleted at the purge, the demo's reset and the hands-on sweep |
| `pilot_next` | A request at the end of a pilot to go on or to talk (24 Dec): what they want, the e-mail address or phone number they give (sealed), a time that suits, a question, who asked (an id) and when; also a copy of a note in the Pilot desk that waits for an answer, with the address its writer signs in with (sealed) | Personal: contact | Legitimate interest (f): Purser's own, R14 | Until the company leaves; one nobody answered before Purser closed the company, until its data is deleted 30 days later | On erasure of the person the contact, the time, the question and who asked are cleared, and the bare request stays; the row is deleted at offboarding, or with that last one by the purge; not in an export with its contact; not restored |
| `pilot_answers` | The three questions at the end of a pilot (24 Dec): would they miss it, what was missing, may Purser ask for a quote, who answered (an id) and when | Free text; an id | Legitimate interest (f): Purser's own, R14 | Until the purge | In the export; not restored into another company; deleted at the purge |
| `time_told` | What a pilot company says invoices cost it today (23 Dec): how many, how many hours, a week or a month, who said so (an id) and when | Technical; an id | Contract (b) | Until the purge | In the export; not restored into another company; deleted at the purge |
| `breach_notices` | What the company was shown about a data leak that touched it (24 Dec): numbers per kind of data, fixed words, notes shared by Purser's owner | Technical; no personal data | Legal obligation (c), Art. 33(2) | Until the purge | In the export; not restored into another company; deleted at the purge |
| `breach_events` | Purser's own register of possible data leaks (24 Dec): a company's id, numbers, times, decisions and reasons, the admin's id; names, addresses and keys are refused where code can see them | Technical; an id | Legal obligation (c), Art. 33(5) | Kept past the purge: the supervisor may ask for it; how long is the owner's to set | Never changed or deleted (database triggers) |
| `sealing_key_changes` | A planned change of this cloud's own sealing keys (25 Dec): public key ids, times and a count; never a key | Technical; no personal data | Legitimate interest (f): security | Kept; one row per change | No company in it: nothing to export or purge |
| `key_uses` | How often an approval key signed and a company's data keys were opened, per hour (25 Dec): public key ids and counts | Technical; the id of a passkey, without its person | Legitimate interest (f): security | 400 days; the last hour an approval key was used until the purge | In the export; deleted at the purge |
| `key_renewals` | The SHA-256 of the next secret of a runner's key to Purser Cloud, until its first use: company id, key id, when. Never a secret | Technical | Contract (b) | Until that first use | Deleted then, and with the purge |
| `runner_ended` | What was ended on the company's own runner, kept so a new machine with an older copy brings none of it back: company id, the ledger's hash, the id of a removed passkey, agent or token or the SHA-256 of a payment's terms, when. No name, no key, no amount | Technical | Contract (b) | Until the purge | `purgeExpired`; in the company's export |
| `sign_in_places`, `session_places` | From which browser (its name only) and which country a person signs in, and where a live session was signed in (26 Dec): to tell them of a sign-in that is not theirs. No address, version or device | Technical; personal data | Legitimate interest (f): security | 90 days after the last use; a session's own, 2 days |
| `approval_browsers` | Whether two people signed one payment in the same browser (26 Dec): a keyed hash of a random mark the page made, per payment and person | Technical; personal data by the person's id | Legitimate interest (f): four eyes on payments | 30 days |
| `cfo_old_passkeys` | A CFO's sign-in passkeys that an owner removed (26 Dec): the public half and when it was made and removed | Personal: an authenticator | Legitimate interest (f): security | Until the person is erased or the company closes | Deleted when the person is erased, when the company closes and with its purge |
| `copies_elsewhere` | What is asked of other services after a person or a company was erased (25 Dec): the service, who asks, from and by which day, what came of it and where the answer is; the numbers of WhatsApp messages still to delete at Twilio; the company's id and, for a person, their id. An address, an account or a phone number in the owner's words is refused ([data-subject-requests.md](data-subject-requests.md#copies-at-other-services)) | Technical; an id | Legal obligation (c), Arts. 17, 19 and 28(3)(g) | Kept past the purge, as the proof: a year after the last line of a list is done | In the person's file and the answer to leaving, and at an address of its own; deleted by the daily job (`runCopiesElsewhere`) |
| `finder_answers` | What a person answered to a finding of the Finder (24 Dec): right or not this one, the kind, the amount it stood for, who (an id) and when; what it was about is a hash, no supplier's name and no invoice text | Financial; an id | Contract (b) | Until the purge | In the export; not restored into another company; deleted at the purge |
| `book_codes` | The company's own ledger accounts, cost centres and VAT codes, and which of Purser's codes each stands for (24 Dec; [docs/book-codes.md](../book-codes.md)); who last changed them (an id) and when | Technical; an id | Contract (b) | Until the purge | In the export; restored; deleted at the purge |
| `book_export_codes` | What the bookkeeping package calls a journal and each supplier (30 Dec 2026; [docs/connections.md](../connections.md#accounting-exports-format-exports)): the supplier's name, which can be a person's (a sole trader), and its code there; who last changed it (an id) and when | Supplier name; an id | Contract (b) | Until the purge, or until a person empties the code | In the export; restored; deleted at the purge |
| `book_exports` | The files a person made for the bookkeeping package (30 Dec 2026; [docs/connections.md](../connections.md#accounting-exports-format-exports)): who (an id), when, which package and period, the ids of the bills and entries in it, and the file's SHA-256; never the file | Technical; an id | Contract (b) | Until the purge | In the export; restored; deleted at the purge |
| `supplier_questions` | That a person asked a supplier for a better invoice (31 Dec 2026; [cloud/src/questions.ts](../../cloud/src/questions.ts)): the invoice's id, the first or second time, for which findings (codes), the language, who asked and who closed it (ids), when, the day to ask again, and which later invoices a person said are not the corrected one (ids), and who said that no other is coming (an id), and when; never the mail, a supplier's name or an amount | Technical; an id | Contract (b) | Until the purge | In the export and in the person's own file; not restored into another company; deleted at the purge |
| `payday_settings` | The company's payment day (31 Dec 2026; [cloud/src/payday.ts](../../cloud/src/payday.ts)): the weekday, the hour and whether other working days get a short message, who set it (an id) and when | Technical; an id | Contract (b) | Until the purge; a new choice replaces it | In the export; not restored into another company; deleted at the purge |
| `key_checks` | "Ask for the key" (1 Jan 2027; [cloud/src/askKey.ts](../../cloud/src/askKey.ts)): who asked which colleague in a call whether it is really them, when, the two digits of that call, an amount if one was named, on what the colleague was told, how it ended, who was warned of a "not me", when the asker saw it, when the passkey that answered was made, and what it signed | Technical; ids of two people | Legitimate interest (f): the company's protection against somebody who poses as a colleague | 30 days; that it was asked and how it ended stays in the security log | In the export; not restored into another company; deleted at the purge |
| `told_messages` | Which message a company was already sent, so that none goes out twice (31 Dec 2026): a day or a proposal's id, and when; no words, no name, no amount | Technical; no personal data | Contract (b) | Until the purge | In the export; not restored into another company; deleted at the purge |
| `pilot_end` | The end of a pilot (21 Dec 2026): the day its notices are about, when its owners were told, when that reached someone and after how many tries, the random receipt they check the deletion with, when it was closed and when everything was gone; no name, address or figure of the company | Technical | Contract (b); showing that the deletion was done | After the purge the row stays, as the proof of it | Not in the export: the receipt's page says the same (`/#/deleted`) |
| `closing_keys` | A company that closed and whose engine still has to drop its people's approval keys: the company's id and since when | Technical | Contract (b) | Minutes: until the engine answered, or until a legal hold on the company is released | Deleted by the five-minute job once the keys are gone; deleted at the purge |
| `engine_companies`, `autopilot_runs` | Which companies run the nightly autopilot; its digests | Financial summary | Contract (b) | 90 days; a purged company's at once | `pruneAutopilot` |
| `sanctions_list`, `sanctions_list_parts` | The official sanctions list (21 Dec): the names, list ids, types and countries the EU (and the UN and OFAC) publish of the persons and entities they list: as committed in the repository, or (since 24 December) as Purser Cloud fetched it itself from the EU's own address, once a day; who stored it (a platform admin's id, or `platform:` and the EU's host). One list for the deployment, no company's data | Public data published by the authorities (personal data of the listed persons) | Legal obligation (c): screening payees against the sanctions in force (Sanctiewet 1977, the EU sanctions regulations) | Until a newer list replaces it: the daily renewal, a deployment's own newer list, or an upload | Replaced in full by the next renewal (`renewSanctionsList`, daily), the next deploy with a newer list (`seedSanctionsList`) or `POST /v1/admin/sanctions` |
| `sanctions_renewal` | How the list's daily renewal went (24 Dec): when it was last tried, whether it worked, a fixed code for why not | Technical, no personal data | Legitimate interest (f): knowing that the screening list is current | One row, overwritten every day | Overwritten by the daily job |
| `key_models` | The kinds of security key the FIDO Alliance reports unsafe (26 Dec), as Purser Cloud reads them once a day from its public list, and how the last reading went. One row for the deployment | Technical, no personal data | Legitimate interest (f): a key that broke may not approve payments | One row, overwritten every day | Overwritten by the daily job (`readKeyModels`) |
| `browser_reports` | What a browser refused on a page of Purser Cloud (26 Dec): the day, the rule of the page's security policy and how often. No page, no address, no person | Technical, no personal data | Legitimate interest (f): to see that a page and its policy no longer fit | 90 days |
| `company_quotas` | That the platform lets a company add more people and keys for some days, until when, why and which admin (26 Dec) | Technical, no personal data | Legitimate interest (f): against abuse | Until the purge |
| `api_key_bindings`, `dpop_proofs` | Which public key a program's API key works with, and the hashed ids of proofs used in the last minutes (26 Dec) | Technical, no personal data | Legitimate interest (f): a copied key opens nothing | Until the purge; a proof's id, a day at most |
| `platform_look_backs` | An emergency act of a platform admin (a freeze): who, why, and what was written when somebody looked back on it (26 Dec) | The admin's id | Legitimate interest (f): accountability of Purser's own admins | As long as Purser runs |
| `sanctions_renewals`, `sanctions_renewal_entries` | Every list renewed that way (24 Dec): its SHA-256, the EU file's SHA-256 and date, when it was fetched, the counts, and the published entries, kept once for each different list; to show which list a payment was screened against. No company's data | Public data published by the EU (personal data of the listed persons) | Legal obligation (c): showing that payees were screened against the sanctions in force | Eight years: past the seven a company keeps its books | Daily job (`renewSanctionsList`); append-only until then |

### Beside the tables above: where else a person can be named

Added on 24 December 2026, after two made-up people were followed through every table ([trace.md](trace.md)): this page did
not name these. [test/privacy-coverage.test.ts](../../test/privacy-coverage.test.ts) now refuses a new table with a column
that can name a person and no row on this page.

| Table | What of a person | Kept | How it goes |
|---|---|---|---|
| `pending_changes` | The body of a change an API key proposed: for a new person their name and e-mail | The body 30 days after it was proposed (a change can be confirmed for one day); who proposed and who decided, until the purge | The daily job (`purgeExpired`); an erasure of the person it names empties it at once and refuses it if it still waited |
| `idempotency_keys` | The answer to a repeated request, as it was given | A day | The daily job. An erasure does not touch it: without its row a request could run twice |
| `pilot_feedback` | What a person wrote to Purser about the pilot, and their yes, maybe or no to whether they would use it (since 27 December 2026), under their id, with the e-mail address or phone number they add when they want an answer | Until they are erased, or the purge | Deleted on erasure (since 24 December); in their own copy |
| `note_answers` | What the owner of Purser answered under such a note (since 28 December 2026), when, by which admin, and whether an e-mail said that there is an answer. Whether the person opened it is kept in their own browser only | As long as the note: until its sender is erased, or the purge | Deleted on erasure, with the note; in their own copy |
| `people_access` | When a person last signed in, and whether an owner switched them off, by id | Until the purge | The purge; the id names no one after an erasure |
| `invoice_work` | A colleague's note on an invoice, under their id | With the books | The purge; the note stays after an erasure, as the company's record of the invoice |
| `headless_kyb` | The beneficial owners an owner typed in the business check (a sandbox): name, share, country | Until the purge, or until an owner sends it again without them | The purge |
| `headless_asks`, `headless_delegations`, `headless_quarantine` | Who asked for a payment, who may sign for the CFO and until when (ids); a refused sender as a SHA-256 | Until the purge | The purge |
| `headless_auditor_links` | The label an owner gave an auditor's link | Until the purge | The purge |
| `shadow_marks`, `card_actions`, `device_revocations` | Who did it, by id; a device's name | Until the purge | The purge |
| `awx_notes`, `awx_fx_notes`, `awx_payout_notes`, `guard_canaries` | Purser's own notes and a label: no person is asked for | Until the purge | The purge |

In each company's engine and in the runner:

| Table | What of a person | Kept | How it goes |
|---|---|---|---|
| `money_steps`, `transfers` (`origin_json`) | Who set a payment in motion, by name: the record that it is never sent twice | With the books | The engine's wipe at the purge; an erasure leaves it |
| `ap_documents` (`filename`, `meta_json`) | The file's name as the company gave it; the numbers and addresses an invoice prints | With the books | The same |
| `ap_file_quarantine` | Who sent a file that was refused, its name, what its mail said of paying it (until the file goes), and who deleted it or let it in | The file 30 days, or a year when kept as evidence; the row until the purge | The daily job deletes the file; the wipe the row |
| `ar_invoices`, `ar_payments` | A customer's contact address; who paid | With the books | The wipe at the purge |
| `callback_tasks`, `second_channel_devices`, `second_channel_confirmations`, `second_factors`, `security_keys`, `security_key_windows`, `pq_legs`, `pq_leg_windows`, `engine_passkey_people`, `engine_enrolment_people`, `engine_barred_people`, `notary_reenrolments` | Who confirmed a bank account by phone, and whose passkey, security key or second device it is (an id, a name or a label), beside what was signed | With the books they prove; a window minutes | The wipe at the purge; an erasure leaves the proof |
| `agent_messages` | What a person and an agent wrote to each other | The runner's own rule: a year (`npm run retention -- --apply`, by hand today) | That command; in an engine the wipe |
| `ap_duplicate_clearances`, `recon_exceptions`, `mcp_firewall_reviews`, `agent_identity_settings` | Who decided, and their note | With the books | The wipe at the purge |
| `customer_passkeys`, `sale_settlements_v2`, `tokenize_txs` | A buyer's passkey label; wallet addresses on the testnet | The company that runs the runner decides | By that company |
| `obligations`, `balance_snapshots`, `autopilot_files`, `key_rotation_heads`, `notary_urls`, `measured_engine_state` | A label, a file's name or a setting: no person is asked for | The same | The same |

At the site's own Worker (`worker/src/`):

| Table | What of a person | Kept | How it goes |
|---|---|---|---|
| `sec_log` | The visitor's network (the address cut short) in a security event | 90 days; the database refuses an earlier delete | On each sync, after 91 days |
| `try_hits`, `ts_hits`, `ts_worlds` | The visitor's address (IPv4 whole, IPv6 cut to its network), to count tries | A day; an hour; until the test world ends | Pruned on the next visit |
| `x402_payments` | The wallet address that paid on the testnet | No end is set for a testnet payment | Not deleted; the same address is on the public chain |
| `hooks`, `alta_tx_cache`, `awx_fx_cache`, `ar_cache`, `mi_cache` | What a partner's sandbox or testnet sent or answered: test data | A cache minutes; a hook a day, 500 at most | Overwritten |

### Hands-on demo (`/try`)

Visitors' test companies hold made-up data only, except in the trial (the pilot in 5 minutes): it keeps the invoices a visitor
uploads for 7 days.

| Table | What it holds | Retention | How it is deleted |
|---|---|---|---|
| `try_companies`, the test companies' rows and objects | Test data; the visitor's network as a salted hash | 24 hours | `sweepTry` |
| `try_salts` | The day's salt | A day | Deleted with the day |
| `try_feedback` | A choice and an optional note of up to 200 characters, the hour it came in, no address | 180 days, by the hour it came in (since 30 November) | The hourly sweep (`sweepTry`, `pruneFeedback` in [cloud/src/try/feedback.ts](../../cloud/src/try/feedback.ts)) |
| `try_tally`, `try_metrics`, `try_status`, `daily_counts` | Counters, no ids | 90 days (`daily_counts`) | `pruneCounts` |

## Purser Cloud: each company's engine (Durable Object)

Each company's engine runs in its own Cloudflare Durable Object, on its own SQLite database with the runner's ledger
schema (below). It holds the same bookkeeping, plus the approval passkeys (their label is the person's name). Offboarding
asks the engine to revoke every person's approval passkey first (`forgetPasskey`); the purge wipes the engine whole
(`wipe`). Its documents are in the object, encrypted under the company's
key since 22 December, and its archive in the cloud's store under `t/<company>/vault/`. Where the object lives (30 November, security review): a
company made since then is recorded in D1 (`engine_placements`, jurisdiction `eu`) and its object created in the EU
jurisdiction; a company made before has no row and keeps the object it has, outside any jurisdiction, until it is moved
(an export into a new EU object; not done yet). Since 26 December the company reads which of the two holds for it on its own
page "Your data", from that row (`cloud/src/engine/placed.ts`); the platform sees which companies are outside, and one made
since the rule that is not in the EU raises an alarm.

These tables hold a person's data beside the books (24 December 2026):

| Table | What | Kept | Erased or deleted by |
|---|---|---|---|
| `supplier_contacts` | A supplier's contact person: a phone number or an e-mail address (separate rows), where an owner took it from (`source`, `source_ref`), when | While the company uses Purser; the contact's own rows until they ask | The owner: export `GET /v1/engine/supplier-contacts/{id}/export`, erasure `POST /v1/engine/supplier-contacts/{id}/erase` (refused while a signed call-back names them, and under a legal hold). Two numbers are one person's only when their last nine digits match and neither names another country (`+31 (0)113` is `+31 113`); a number without its country, on file with two countries, is refused with the question which one. What stays after an erasure: the invoices that carry the number (bookkeeping: the document encrypted, the text read from it not), in the audit log a plain SHA-256 of the number's last nine digits (`callback.contact_added`, part of the chain, and short enough to be guessed back), and a verified payee change's own sentence (`payee.change_verified`, also in the signed terms) |
| `ap_corrections` | What a person corrected in an invoice's reading, or typed for a document nobody could read: every field as it was read and as they made it (the supplier's name, account and amounts), the name of who did it, when | With the books: it is the invoice's own evidence, recorded once and never changed (the database refuses an update or a delete) | The engine's wipe at the purge. An erasure of the person who corrected leaves their name in it, as in the record of who approved a payment (Art. 17(3)(b), the books) |
| `ap_booking_changes` | Each change of how a bill is booked: the account, cost centre and VAT code of its lines before and after, who (an id), when, and the reason they typed | With the books: a change is recorded once and never changed (the database refuses an update or a delete) | The engine's wipe at the purge. An erased person's id then names no one; the reason stays, as a note in the books |
| `month_end_answers`, `month_end_waiting` | What a person answered to a line of the month's end (1 January 2027; [month-end.md](../month-end.md)): what is booked, with the supplier's name, who (an id) and when; and which bills waited for their supplier when a month was closed | With the books; what waited at a close is never changed | The engine's wipe at the purge; an erased person's id then names no one |
| `ap_paid_elsewhere` | A bill a person said was paid another way: how, the day when known, its number, supplier and the account's SHA-256, the internal id of who closed it, and of who opened it again with their reason | With the books: it says why Purser never paid the bill, and is kept when the bill is opened again | The engine's wipe at the purge |
| `ap_hold_clearances` | Each hold a person ended with their passkey: which invoice, the reasons, who (an id) and their note, when, and when and why it ended | With the books | The engine's wipe at the purge; an erasure leaves it, for the same reason |
| `ap_finder_facts` | What the Finder read from each invoice to compare it with others (24 Dec): its lines, the months it bills for, a discount, a renewal, and whom it is for (a participant, employee or policy) as a short hash only; made from the document by code, encrypted in a company's engine, no bank account | With the books | The engine's wipe at the purge; made again from the document when it is gone |
| `account_token_key` | The key of the tokens that stand for suppliers' accounts in the cloud's database (25 Dec): random, of this ledger alone | With the books | The engine's wipe at the purge: the tokens then say nothing |
| `bank_files` | The SEPA file (pain.001) made for the company's own bank: the payee's name and IBAN, the amount, the terms' SHA-256 | With the books | The engine's wipe at the purge. Not encrypted by Purser (Cloudflare encrypts it at rest); a second request gives back the same bytes |

What "Your data" in the portal says (Records, Your data; `cloud/src/yourData.ts`) is made from the same lists the purge
and the sealing use: who processes it, how long each kind stays (backups included: D1 Time Travel and the engines'
point-in-time recovery, 30 days), what outlives the purge (`KEPT_PAST_PURGE`, a row each), what an erasure never touches
(a name stays in the record of who approved: the engine's approvals, `payment.rationale`, `signed_by` in the monthly
reports, beside the terms' hash the passkey signs, in hash-chained audit rows; only the account becomes a pseudonym), and what is encrypted with the company's own key: `tenant_deks`, `sealed_files` and
`engine_file_keys`, which the purge deletes before the files themselves, so a copy left anywhere no longer opens once the backups' 30 days
are over; the nightly off-site copy, once switched on, holds those keys too and has no end date yet. The text read from an invoice (`reading_json`, with the full IBAN) is not encrypted by Purser.
Encrypted with the company's own key; Purser can open them to do its work; not end to end.

## Purser Cloud: logs

The Worker writes one log line per request and per security event: the route's pattern (never the URL or its query),
the status, the company's id, the caller's id and the network (IP cut to its network). Never a body, a token or a name.
Cloudflare's Workers Logs keep them for the period of the account's plan (`observability` in
[cloud/wrangler.jsonc](../../cloud/wrangler.jsonc)); the owner should check that period in the Cloudflare dashboard.

Since 30 November both Purser Cloud Workers (`cloud/wrangler.jsonc`, `cloud/wrangler.try.jsonc`) have Cloudflare's
invocation logs off. An invocation log records the request's full URL, query string included, and some of Purser
Cloud's URLs carry a secret there that Purser cannot move: an OAuth or OpenID provider sends its one-time `code` and
`state` to `/v1/connect/{provider}/callback` and `/v1/auth/oidc/{provider}/callback` in the query (the protocol's
redirect), and a staged export's link for a browser carries its signature as `?sig=` (a program can send it in the
`x-purser-export-link` header instead). Each of those is single use and short-lived (a code minutes, an export link 15
minutes), but none of them belongs in a log. `test/workers-observability.test.ts` holds both configurations to it, and
holds the Worker's own request line to the route, never the query. Invocation logs kept before the change stay until
the plan's period ends them.

Since 21 December 2026 the site's Worker (`worker/wrangler.jsonc`, kit11: the public pages, the pilot form and its
sign-in, the relay) has invocation logs off too. Each of its invocation logs recorded the full URL (the pilot form's
sign-in callback carries the provider's one-time `code` in the query), the request's headers and Cloudflare's location
fields for the visitor (`request.cf`: country, city, postal code, latitude and longitude, the network's AS number), none
of which running the site needs. Its own request line ([worker/src/requestLine.ts](../../worker/src/requestLine.ts))
holds the method, the path without its query, the status and the time taken: no network address, no user agent, no
location, no header. Its security events (`security.*`, [worker/src/core.ts](../../worker/src/core.ts)) keep the
network address they need (R6). `head_sampling_rate` stays 1: every request keeps its line, and a security event is
never sampled away. `test/workers-observability.test.ts` holds the three configurations and the line's fields. It takes
effect at the Worker's next deploy; what Cloudflare already holds goes when its period ends. Workers Logs keep log lines
at most 7 days (Cloudflare's documented maximum, read 21 December 2026); the owner confirms the plan's own period in
the dashboard. What Cloudflare attaches to a log line of the Worker's own (its ids, the script, the time) is
Cloudflare's metadata; after the deploy the owner checks in the dashboard that no `request.cf` field appears on it
([owner-checklist.md](owner-checklist.md)).

### Swept daily for personal data and secrets

The daily job reads back what Purser Cloud stores and reports where a key, a whole account number or an e-mail address
sits, never the value (P15-010): the newest rows of every log table ([cloud/src/storeSweep.ts](../../cloud/src/storeSweep.ts),
`test/cloud-store-sweep.test.ts`) and, since 12 December, the object store
([cloud/src/blobSweep.ts](../../cloud/src/blobSweep.ts), `test/cloud-blob-sweep.test.ts`). In the object store a
company's documents, mail, vault and staged export hold accounts and addresses by design: those are counted per place
(the inventory of where personal data lives); a key in any object, an object outside those places, an object of a
company that is gone or was purged (its row kept as `[purged]`) and an export past its day are findings, logged as an error with the place, the company id and a
short hash of the object's key (a vault key spells a supplier's name). Each object's first 256 KiB is read; a store
larger than one day's 500 objects is read in a window that moves each day, so every object is read within a few days.
A compressed PDF stream is not decompressed: its text is not read.

## Secrets at rest in Purser Cloud

The secrets the database holds, and how (30 November):

| What | Table, column | How it is held |
|---|---|---|
| API keys, enrolment secrets, OAuth states and codes, consent forms, visitor tokens | `api_keys.secret_sha256`, `enrolments.token_sha256`, `oauth_states.state_sha256`, `oauth_codes.code_sha256`, `oauth_consents.token_sha256`, `try_companies.visitor_sha256` | SHA-256 only |
| The company's OAuth tokens and PKCE verifiers | `oauth_connections`, `books_connections`, `oauth_revocations.token_sealed`, `oauth_states.verifier_sealed` | Sealed: AES-256-GCM ([cloud/src/sealed.ts](../../cloud/src/sealed.ts)) |
| The webhook's signing secret | `webhooks.secret` | Sealed, the same scheme ([cloud/src/sealedFields.ts](../../cloud/src/sealedFields.ts)) |
| Alert targets: phone numbers, e-mail addresses, Slack and Teams URLs, ntfy topic URLs | `alert_targets.target` | Sealed |
| How somebody asked to be reached at the end of a pilot | `pilot_next.contact` | Sealed |
| Slack and Teams incoming-webhook URLs | `chat_hooks.url` | Sealed |
| A link or an accepted invite with Google, Microsoft, GitHub or Apple under way: its nonce and PKCE verifier | `oidc_states.nonce`, `oidc_states.verifier` | Plain text, good for ten minutes: deleted when used, or once expired at the next sign-in start |
| The company's webhook URL | `webhooks.url` | Plain text: shown to the owners (`GET /v1/webhook`). A receiver that puts a token in its own URL has it held in plain text; the signature, under the sealed secret, is what proves an event came from Purser |

A sealed value is AES-256-GCM with a fresh IV under the Worker secret `OAUTH_TOKEN_KEY` (never in the database), bound
by its additional data to its table, column, company and row: copied to another company's row, another row or another
column, it does not open, and nothing is sent with it. The API masks the targets as before (an address as
`c***@example.com`, a number as `+31******78`, a URL as its host) and never returns the webhook secret after it is set.
None of these columns is in an export (`SECRET_COLUMNS` in [cloud/src/privacy.ts](../../cloud/src/privacy.ts)).

Rows written before 30 November hold the plain value. They keep working as they are, and the daily job seals each of
them (`resealPlaintext`), writing a row only if it still holds the value that was read, so no value is lost or
overwritten. Without `OAUTH_TOKEN_KEY` (as with the OAuth tokens, which are not stored at all without it) the cloud
stores no new webhook, alert target or chat hook: it answers 409 and names the secret to set. Losing the key means the
owners set their webhooks, alert targets and chat hooks again, as they connect their OAuth accounts again.

What sealing does not cover: someone who holds both the database and the Worker's secrets (the Cloudflare account)
can open every value; the Worker opens them in memory to send; and Slack, Teams, Cloudflare's Email Sending or Resend,
Twilio and the company's own webhook receiver see what is sent to them.

## A company's data at rest in Purser Cloud: what Purser encrypts

Checked in the code on 22 December 2026. Cloudflare encrypts all of it at rest under its own keys (D1, R2, Durable
Objects); this table is about what Purser adds, under a key of the company. Neither deployment binds an R2 bucket today
(`cloud/wrangler.jsonc`, `cloud/wrangler.try.jsonc`), so the files are in D1 (`cloud/src/blobsSql.ts`); with `DOCS` bound
they would be in R2. Both go through the same wrapper (`cloud/src/sealedFiles.ts`, `cloudBlobs`).

| What | Where | Encrypted by Purser | By what |
|---|---|---|---|
| Supplier documents (PDF, XML) of the read model | `t/<company>/docs/<sha256>` in D1 `cloud_blob_parts` (or R2) | Yes, since 22 December | A key per file, wrapped in `sealed_files` under the company's `documents` data key, or its own KMS key |
| Received e-mail, whole, attachments included | `t/<company>/mail/<sha256>.eml`, same store | Yes, since 22 December | The same |
| The archive (documents, payment records, each year's index) | `t/<company>/vault/…`, same store | Yes, since 22 December | The same |
| Staged exports, up to a day | `exports/<company>/…`, same store | Yes, since 22 December | The same |
| Documents the engine keeps | Durable Object, `do_sealed_docs` (before: `do_doc_chunks`) | Yes, since 22 December | The company's engine file key (`engine_file_keys`, wrapped the same way), a derived key per document |
| A scan's transcription (the text Claude read from the page) | Durable Object, `ap_scan_readings.transcription` | Yes, since 22 December | The engine file key, a derived key for text |
| The line with the supplier's name, cut out of a scan (sandbox on Azure only), for the person who looks at it while it is held | Durable Object, `ap_scan_readings.boxes_json`; no copy in D1, in an export or in a log | Yes, since 1 January 2027; without a key it is not kept | The engine file key, as the transcription; it goes with its document and with the company, and is sealed again when the key was replaced |
| The models' prompts and words beside the audit chain | Durable Object, `audit_blobs` | Yes, a key per record; since 22 December that key (`audit_blob_keys.key`) is itself encrypted under the engine file key. Keys written before stay in clear beside them: the table refuses any update | AES-256-GCM (`src/audit/seal.ts`) |
| The company's KYB form and its owners' names; the exact terms of an ask through the API, a chat or a mail | D1 `headless_kyb.company_json`, `ubos_json`; `headless_asks.terms_json`, `terms_sha256` | Yes, since 24 December; what was stored before is encrypted by the daily job | The company's `fields` data key, or its own KMS key (`cloud/src/sealedContent.ts`). An ask's `terms_sha256` too: a readable SHA-256 would let account numbers be tried against it. One exception: a stop of the agents asked while the key is away stands readable as a fixed sentence, until the daily job (`cloud/src/headless/stopAsk.ts`) |
| Purser's identity check of a pilot company | D1 `pilot_kyb`, all but whether the domain matched, who confirmed it, when, and how long it is kept | Yes, since 24 December, the same way | A data key of Purser itself, so that the record opens for its seven years after the company's keys are gone |
| OAuth tokens, webhook secrets, alert targets, chat hooks | D1, see above | Yes | The company's `oauth` and `fields` data keys, or its own KMS key |
| **The fields read from an invoice** (supplier, invoice number, amounts, IBAN's last four and the account on file, lines) | D1 `invoices`, `vendors`, `payments`, `transactions`, `object_history`, `ledger_*`, `supplier_list`; Durable Object `ap_invoices` (`reading_json`, `findings_json`, `lines`), `ap_codings`, `beneficiaries`, `bank_statement_entries` | **No** | Searched, joined and compared on; see the proposal below |
| Full IBANs and read text in the engine, and the accounts' fingerprints there and in the cloud's supplier list and readings (since 24 December) | Durable Object `ap_invoices.reading_json`, `invoices.extracted_json`, `payee_changes`, `payee_adds`, `ap_corrections`, `bank_files.xml`, `agent_messages.text`; `iban_sha256` and `account_sha256` wherever they stand | **Only with `PURSER_SEAL_ACCOUNTS` on** (off by default) | Keys derived from the engine file key: AES-256-GCM for the text, HMAC-SHA-256 for the fingerprints. The cloud's list and readings hold a token under the ledger's own key (`account_token_key`) where a company has no marks, never the plain SHA-256 of a new row. What stays readable: [key-management.md](../security/key-management.md#a-companys-accounts) |
| The agents' messages to each other | Durable Object `agent_messages.text` | Yes, since 24 December, whatever the setting above; messages from before stay readable until the ledger is converted or they go, a year after they were sent | A key derived from the engine file key, AES-256-GCM. A company's own runner has no such key |
| What was signed: a payment's terms, a new supplier's full account, a delegation | Durable Object `proposals.terms_json`; D1 `headless_delegations.terms_json` | **No** | It must stay exactly as it was signed |
| The company's own account | Durable Object `settings` | **No** | |
| The people who sign in: names, e-mail addresses, linked identities | D1 `users`, `identity_links` | **No** | |
| Suppliers' phone numbers and e-mail addresses, for a call-back | Durable Object `supplier_contacts`, `callback_tasks` | **No** | |
| Who signed the pilot agreement | D1 `pilot_agreement` | **No** | |
| Disputes, the events the agents work from (their inbox), which model said what | Durable Object `disputes`, `dispute_decisions`, `inbox`, `world_events`, `ai_provenance` | **No** | |
| Reasons and notes people type | Durable Object `approvals`, `ap_duplicate_clearances`, `ap_hold_clearances`; D1 `headless_quarantine`, `legal_holds`, `pilot_feedback`, `note_answers` | **No** | |
| The audit chain's rows, and the security events | Durable Object `audit_log`; D1 `audit_rows.payload_json`, `security_events` | **No** | Hash-chained; free text is sealed beside the chain (above) |
| The simulated bank and the engine's marks | Durable Object `do_state` | **No** | Test money |
| File names, object keys (an archive key spells the supplier's name), sizes | D1 `documents.filename`, `cloud_blobs.key`, `sealed_files.blob_key`; `ap_documents` | **No** | |
| Answers kept for a repeated request (24 hours), changes waiting for an owner (emptied once decided, expired or the person erased; kept under a legal hold), a trial's report | D1 `idempotency_keys.body`, `pending_changes.body`, `pilot_five_reports.body_json` | **No** | |
| What was sent to the model | Not kept, beyond the prompts beside the audit chain above | | |

This is encryption at rest, not end-to-end encryption: the Worker opens the files to read, check and archive them, and
whoever holds both the store and the Worker's secrets (the Cloudflare account) can open them. The SHA-256 of a document is
its fingerprint, always over the plain bytes; it encrypts nothing. How it works, how it fails and how it is rotated:
[docs/security/key-management.md](../security/key-management.md#the-companys-files).

### Accounts as tokens in the cloud's database

Since 25 December 2026 Purser Cloud's database (D1) holds a supplier's account as its last four and a token, not as its
SHA-256: there are few enough account numbers to try them all against a plain hash. The token is an HMAC-SHA-256 of that
hash under a random key that each company's engine makes and keeps to itself
([src/ap/accountToken.ts](../../src/ap/accountToken.ts)). It says whether two accounts are the same, which is all the
database asks (is the account on this invoice the one on your supplier list?). The key stands in another store than the
tokens and goes when the engine is wiped.

What still holds an account, or its plain hash:

- **The engine**, where payments are made: the invoice as read with the full IBAN (`ap_invoices.reading_json`), a request to
  add or change a supplier, a bank file, and `iban_sha256` of a supplier on file, which the CFO's signed terms are compared
  with. A token there would stand beside the number it hides.
- **The database, from before that day**: older versions of an invoice's row (`object_history`), a supplier list that was
  not imported again, and a row of an invoice until its engine next feeds the database.
- **A runner from before that day** still sends the hash: Purser Cloud leaves it out before the invoice is written.
- **A company without an engine** (its own runner pushes): the list keeps the last four alone, and says "not compared" where
  a full IBAN was given, never "the same".

Tests: `test/account-token.test.ts`, `test/cloud-pilot-logic.test.ts`.

### Proposal: the searched columns

The accounts' part was built on 24 December, off by default ([key-management.md](../security/key-management.md#a-companys-accounts)). The rest is
not built. Encrypting the supplier, invoice number and amounts in `invoices`, `vendors`, `payments`, `transactions`
and `object_history`, and `reading_json` in the engine, would take:

1. A keyed fingerprint (HMAC-SHA-256 under a subkey of the company's data key) in a column of its own for each value that
   is looked up exactly: invoice number with supplier (duplicates), IBAN (the account on file, copies across suppliers),
   supplier key (joins). It shows which rows are equal, and nothing more.
2. The value itself sealed as the other fields are (`cloud/src/sealedFields.ts`), opened after the query. Searching for a
   part of a name, sorting by supplier and the register's filters then run in the Worker over the company's own rows, or
   go: `cloud/src/read.ts` pages and sorts in SQL today.
3. In the engine, `json_extract` over `reading_json` (`src/fraudintel/ledger.ts`) replaced by columns with fingerprints.
4. The hashes of the sync batches, the audit rows and the terms still over the plain values, as now.
5. A migration that writes both, compares, and only then drops the plain columns; a rotation of the HMAC key recomputes
   every fingerprint.

Amounts and dates would stay plain: the totals, ageing and VAT reports are sums in SQL.

## Pilot requests (the site's Worker)

Since 30 November the pilot form on [/business](../../src/redesign/business.ts) sends the request to the site's own
Worker (kit11, [worker/src/pilotDesk.ts](../../worker/src/pilotDesk.ts)), which keeps it in its own instance of the
relay's Durable Object ("pilot"). What is kept, why and for how long is in one place in the code,
[src/business/pilotRequest.ts](../../src/business/pilotRequest.ts), and the record of processing names it (R10,
[docs/compliance/gdpr.md](../compliance/gdpr.md)).

| Table | What it holds | Category | Purpose and basis | Retention | How it is deleted |
|---|---|---|---|---|---|
| `pilot_requests` | Name and work e-mail address, the time it came in and its reference (`PR-…`); the optional fields are in `pilot_extra` (since 10 December: any field not asked for is refused; the `company` and `message` columns of 30 November stay empty, and requests from before keep theirs until their 12 months are up). Since 22 December, while `PILOT_SEAL_KEY` is set, these columns are empty and the words are in `pilot_who`; older rows follow, a few an hour, each read back from its seal before its plain columns are emptied | Personal: identity, contact | Answering a pilot request: Art. 6(1)(b), steps taken at the person's request prior to entering into a contract | 12 months from the time it came in | Deleted by the Worker's hourly job (`pilotPrune`) and before every request to the desk (`prune`) |
| `pilot_who` | Since 22 December, who sent a request: the name, the e-mail address and an older request's company and message, sealed as one value (AES-256-GCM, a key per request, [worker/src/pilotSeal.ts](../../worker/src/pilotSeal.ts)), with a keyed fingerprint of the address (HMAC-SHA-256) to find it again; only while `PILOT_SEAL_KEY` is set. Never the sample invoice's file name: that is on the file's own row (`pilot_files`) and goes with it | Personal: identity, contact | The same as its request | As long as its request | Deleted with its request by `prune` |
| `pilot_idem` | Each request's key against duplicates (the form's own random key, or a fingerprint of the two fields: keyed while `PILOT_SEAL_KEY` is set, else a SHA-256), with its reference | Technical; derived from personal data | The same (a double click is one request) | Ten minutes | `prune`, on every request and hourly |
| `pilot_confirmed` | Since 27 December 2026, whether the confirmation e-mail of a request was handed to the mail service: yes or no, the service's own error code, when, and how many tries; by its reference, nothing of the person | Technical; about a request | Answering the request (the owner sees that a person heard nothing, and sends it again) | As long as its request | Deleted with its request, and on erasure |
| `pilot_status` | The owner's status for each pilot request (new, replied, done, spam) and when it was set, by its reference; nothing of the person | Technical; about a request | Answering the request (the owner keeps track of which were answered) | As long as its request | Deleted with its request by `prune` |
| `pilot_extra` | Since 15 December, what a person adds if they like: a phone number, where they are based, a comment; a row only when one is given, by its reference. Since 21 December each value is sealed at rest while the Worker secret `PILOT_SEAL_KEY` is set (AES-256-GCM, a key per request and column by HKDF; [worker/src/pilotSeal.ts](../../worker/src/pilotSeal.ts)); while it is not set the values are stored as they came, and /inbox says so | Personal: contact, and what they choose to write | The same as its request | As long as its request | Deleted with its request by `prune` |
| `pilot_files` | Since 15 December, a sample invoice the person chose to send: one PDF of at most 2 MB, its file name, size and SHA-256; it may hold a supplier's and the company's details. Downloadable by the owner from /inbox or the tab Requests of Purser Cloud's own page, never opened or read by the desk or the AI (until 24 December 2026 it was also attached to the owner's notice e-mail). Since 21 December sealed at rest like `pilot_extra` while `PILOT_SEAL_KEY` is set, bound to its reference and SHA-256: a changed or moved file is refused, never served; since 22 December its file name is sealed too, as a value of its own on this row | Personal and business: what the invoice shows | Answering the request (b) | 90 days, or as long as its request if shorter | Deleted by `prune` |
| `pilot_signin` | Since 20 December, which provider (GitHub, Google or Microsoft) a person signed in with to fill in the form, by its reference; only when the e-mail sent is the one the provider gave. No token, id or other detail of the account is kept (`worker/src/pilotSignin.ts`) | Personal: about the request | The same as its request | As long as its request | Deleted with its request by `prune` |
| `pilot_funnel` | Since 15 December, the pilot form's counter: per UTC day, how many times the form was opened and started, and since 21 December 2026 how many times Home and `/pilot` were opened (the page's name and the day); counts only, no cookie, no id, nothing of a person (the network address only in `hits`, ten minutes, against abuse) | Technical | Legitimate interest (f): seeing whether the pilot form works | 14 days | `prune` |
| `pilot_pow_used` | Since 15 December, the form's bot check (a proof of work in the browser, no third party): the random part of each challenge used, so one answer sends one request; nothing of a person | Technical | Security (f): keeping scripted requests out | 30 minutes | `prune` |
| `hits` (the "pilot" instance) | The network address (an IPv6 address cut to its /64) of each attempt, for the rate limit: in front of the desk the site's Worker puts a key in its place that changes each UTC day. Since 24 December also one row for each request stored, and one for its IPv6 /48, so one network cannot fill the day; and one row with no address when the owner was told that the day is full | Personal: online identifier | Security (f) | Ten minutes; a stored request's row one day | `prune` |

The form also carries a honeypot field (`leave_this_blank`, out of sight and out of the tab order). Since 28 December 2026
a filled one is only noted in the log, without its value, and the bot check decides: a browser that fills in forms by
itself had filled it for people, and their requests were lost. Its value is never kept.

Since the same day an address counts once its owner pressed the button in the confirmation (`pilot_verify`: the reference and
the time). Not pressed within 14 days, and not answered by the owner, the request is deleted with everything in it. The domain
of an address, never the address, is asked at Cloudflare's DNS resolver to see whether it takes mail; nothing of it is kept.

What became of a confirmation (delivered, sent back, stopped as spam) is kept with its request, as a word and the
receiving server's codes (`pilot_mail_way`), and goes with it. Purser Cloud's admin page reads the requests from this desk
over a service binding each time it is opened (`cloud/src/pilotAsks.ts`) and stores none of them.

Who reads them: the owner only, in the tab Requests of Purser Cloud's own page (a platform admin), or at `/inbox` or
`GET /api/pilot-requests`, with the inbox key (`PILOT_INBOX_KEY`) or after
signing in at Cloudflare Access with an address on `PILOT_OWNER_EMAILS`; never public. Only a deployment without an inbox
key takes the relay's token here, and then opens nothing of the two desks below: a copy or an erasure by e-mail address,
which reaches those desks too, is refused until the key is set (by reference it reaches the request alone). Cloudflare
stores them (the Durable Object's region is not pinned). Since 10 December the team is also told of each stored request
at once: when the owner has set the Worker secret `PILOT_NTFY_URL` (an ntfy topic of the owner's), or else the uptime monitor's `UPTIME_NTFY_URL` (the owner's choice, 10 December: the same topic), one notice goes there,
and to the owner's Telegram, WhatsApp or Discord when set. Since 22 December 2026 it says that there is a new request, its
reference and the link to that tab (to /inbox until 28 December), and nothing of the person (before that it named the person, with the phone number, the
place and the comment when given; those older notices are deleted by hand). Since 24 December 2026
the e-mail through Cloudflare's Email Sending to the owner's own verified address (`PILOT_EMAIL_TO`) says the same and no
more: no name, no address, no file. Until then it carried the whole request and the sample invoice, with Reply-To the
visitor's address; those older e-mails are deleted by hand. The
Worker's log line for it says only the reference and whether it was delivered. Unset, nothing is sent and the request is stored all the same.
Since 15 December the person also gets one confirmation e-mail at the address they gave, through Cloudflare's Email
Sending: fixed words with the reference, the day and, since 27 December, the pilot pass of the page: its seal, drawn from
a hash of the name and the address, and the name itself when the person ticked that on the page and it is a plain name
(that tick is not kept). Nothing else they typed, Reply-To `pilot@purseragent.com` (worker/src/pilotMail.ts `pilotConfirm`). No model reads a pilot request (an AI guess of its kind, by Cloudflare Workers AI, ran on 15 December and was
removed the same day, with its table and every guess it had stored: `DROP TABLE pilot_ai` in the desk,
`test/pilot-no-ai.test.ts`).

Since 20 December a person may sign in with GitHub, Google or Microsoft to fill in the form
([worker/src/pilotSignin.ts](../../worker/src/pilotSignin.ts)), and since 21 December signing in sends the request at
once (the line under the buttons says so before the click). The provider sends the account's name and verified e-mail
address (GitHub: the primary verified address, `read:user user:email`; Google and Microsoft: `openid email profile`,
the id_token checked); nothing else of the account is read, and no token is stored, logged or sent to the page. Two
cookies carry the flow, each signed, `__Host-`, HttpOnly, Secure, SameSite=Lax and ten minutes long: `__Host-pilot_oauth`
(state, PKCE verifier and nonce, from the click to the provider's answer) and `__Host-pilot_id` (the name and e-mail,
read once by the form). The desk keeps only the provider's name (`pilot_signin`).

A person's rights over their request (21 December 2026): the owner exports everything held for one e-mail address or
reference, or erases it with every row beside it, through `POST /api/pilot-requests/subject` behind the inbox key
(`{ "action": "export" | "erase", "email" | "reference" }`; [worker/src/pilotDesk.ts](../../worker/src/pilotDesk.ts),
`test/pilot-subject-rights.test.ts`). The address travels in the body, never a URL; the log line names the action and
the count only. Copies outside the desk (the notices in the owner's channels and mailbox, the confirmation e-mail) are
deleted by hand; the answer lists them. How a request is answered: [data-subject-requests.md](data-subject-requests.md).

## The Growth desk (the site's Worker)

Since 21 December 2026 the owner's inbox has a second desk ([docs/growth/growth-desk.md](../growth/growth-desk.md),
[worker/src/growthDesk.ts](../../worker/src/growthDesk.ts)): it helps the owner decide which company to write to and
drafts the message. Its data lives in the same private store as the pilot requests, behind the same key and Cloudflare
Access, and nowhere else: never in this repository, never in a log line (a line names the action and whether it worked).
Everything of a company or a person in it is sealed at rest as the sample invoices are (AES-256-GCM, a key per row,
[worker/src/pilotSeal.ts](../../worker/src/pilotSeal.ts)); a random id, where the conversation stands and dates stay in
the clear. Without the Worker secret `PILOT_SEAL_KEY` none of it is stored. A row that no longer opens is never shown or written to, and while one line of the do-not-contact list does not
open, nothing can be written to anyone.
The record of processing names it (R18, [docs/compliance/gdpr.md](../compliance/gdpr.md)).

| Table | What it holds | Category | Purpose and basis | Retention | How it is deleted |
|---|---|---|---|---|---|
| `growth_leads` | A company the owner checked: its name, website, the facts read on its own page with the passage, the one address the owner typed in, where it was found, the words there that ask for offers (the consent for a first e-mail), the legal form, and where the conversation stands | Business; personal where the address or the company is a person's | Writing to a company about a pilot that may fit it: Art. 6(1)(f) ([the assessment](../compliance/legitimate-interest.md#r18)) | 90 days when nothing was sent; 12 months after the last message | `prune`, hourly and at each look at the desk; at once with *Erase* or *They said stop* |
| `growth_drafts` | The one message being prepared | The same | The same | As long as its company, or until it is sent | With its company; when marked as sent |
| `growth_sent` | What the owner says was sent: the words, the address and the day | The same | The same, and showing what was sent | As long as its company | With its company |
| `growth_blocked` | The do-not-contact list: the SHA-256 of an address and of the company's domain, why and the day; no name, no address. The hash is sealed too, so a copy of the store cannot be tested against a guess | Pseudonymous | Honouring an objection (Art. 21(3)) | As long as Purser writes to companies | Not deleted: it is what remembers the stop |
| `growth_weeks` | The week's drafts for Purser's own channels: theme and questions | None of a person | Purser's own posts | 180 days | `prune` |
| `growth_spend` | What the desk's agents cost per UTC day | Technical | The day's budget | 30 days | `prune` |

Where it comes from (Art. 14): the company's own website, its KvK listing, LinkedIn as the owner read it, or the person's
own invitation; every first message says which, and links [/privacy](../../src/redesign/privacy.ts). What people write
back is read once, by code, for a request to stop, and is not kept, unless the owner ticks *Keep the whole message* on the
company's record ([below](#the-company-desk-the-sites-worker)). With the agents switched on (`GROWTH_AGENTS`), the
words of the one page the owner asked for go to Anthropic with e-mail addresses, phone numbers and account numbers taken
out, and the company's name; the address, the messages and the answers never do. A person's rights: the export and the
erasure by e-mail address above cover this desk too.

## The company desk (the site's Worker)

Since 22 December 2026, in the same store and behind the same sign-in: the owner's start page
([docs/growth/company-desk.md](../growth/company-desk.md), [worker/src/companyDesk.ts](../../worker/src/companyDesk.ts)).
Today itself holds nothing of a person. *Companies* does: the owner's records of who Purser talks to
([worker/src/crmDesk.ts](../../worker/src/crmDesk.ts)). A record links the lead and the pilot requests of one company. It
copies nothing of them until a pilot or a contract starts: then it takes over the company's name and website and each
person's name and address, because it outlives them. Somebody with a free mailbox and no company gives the record their own
name.
Every word that names a company or a person is sealed, and search goes by keyed fingerprints. Without `PILOT_SEAL_KEY`
none of it is stored. No model reads it, and it goes to no other company. Two ways out, both a file the owner takes: one
person's copy, and everything at once, only within five minutes of a new sign-in. What a person writes back is read once, for a request to stop and for a question one of Purser's own pages answers, and not kept, unless the owner
ticks *Keep the whole message*: then it is sealed and goes with the record. Log lines hold the action and whether it worked.

When one person is erased, by *Erase* beside them or by e-mail address:

- **Nobody else is on the record**: the conversation, the files, the next step and the answer about the second person go
  too, and the whole record when its name was that person's. A company's own name stays.
- **Others are on it**: their conversation stays, and it may name the person. The answer and the page count what stays
  (lines, files, kept messages, answers), for the owner to read. A record that had the person's name gets another. The
  answer always says which name the record still has.
- **The second person** is the owner's own words. Export and erasure by address reach an answer that holds the address or
  the person's whole name, and say which other records name somebody there. A first name alone counts only on the
  person's own record.
- **One record at a time**: *Erase* beside a person reaches that record. By e-mail address every record is looked at; the
  page says so.
- **By reference alone** only the request goes. The answer says when the company's record still holds the person's copy.

| Table | What it holds | Category | Purpose and basis | Retention | How it is deleted |
|---|---|---|---|---|---|
| `company_watch` | What the last look read: the health of Purser's own Workers, alarm names, failed scheduled checks, dates of the domain and certificate, names of missing settings (never a value) | Technical | Seeing what is wrong | One row, replaced every hour | By the next look |
| `company_later` | The id of an item the owner put off, and when it comes back | Technical | *Not now* | Until it comes back, a week at most | `prune` |
| `crm_companies` | A company: its name and website where no lead or request says them, the next step the owner planned, the four answers from the first talk (the bookkeeping package, the direct debits, a G-account, and who the second person is: a name), where the agreement stands (sent or signed, version, day), and the agreed price with its first day; sealed | Business; personal where the company is a person's, and in the answer about the second person | Keeping up a conversation between businesses (f), a pilot they asked for (b) | [How long](../compliance/marketing-outreach.md#how-long): 90 days never written to, 12 months after the last contact, and while a pilot or contract runs | At each look and hourly; at once with *They said stop* or *Erase* |
| `crm_people` | A person at that company: name, role, address, where it was found, the words there that ask for offers; sealed | Personal: identity, contact | The same | As its company | With it, or alone with *Erase* beside the person |
| `crm_events` | What happened: the owner's one-line notes of answers and calls, a message only when the owner ticked that, the stage and the pilot's days; sealed | Personal: what was said | The same | As its company | With it, or one line at a time |
| `crm_files` | A file the owner adds: at most 1.5 MB, its name and bytes sealed | Business, personal: what the file shows | The same | As its company | With it, or alone |
| `crm_links`, `crm_index` | Which lead and request belong to which record; keyed fingerprints (HMAC-SHA-256) of the words a record is found by | Pseudonymous | Finding a record | As its company | With it |
| `crm_audit` | What left or was erased: the kind, how many and when; no name | Technical | Showing that a right was honoured (Art. 5(2)) | A year | Hourly |
| `company_morning` | Whether the owner wants the morning message, and the day of the last one; the message holds counts, no company and no name | Technical | Running the desk (f) | One row, written over | The next morning |
| `company_cases` | A security report or a request about somebody's data that the owner pasted: which of the two and when; not whose it is or what it said | Technical | Keeping the law's term (c) | A year after it was handled; an open one stays | Hourly |
| `company_ideas` | A question kept as an idea for an answer page; refused with an address, a number or a name from the records in it; sealed | Technical | Better answers on the site (f) | 180 days | Hourly, or *Remove* |

A person's rights: beside each person the page says why their data is held and until when, gives a copy and erases them;
the export and the erasure by e-mail address above cover these records too.

## Page views (the site's own count)

The site counts how often Home and `/pilot` are opened, by itself: the page's name and the UTC day (`pilot_funnel` above;
[src/business/pilotRequest.ts](../../src/business/pilotRequest.ts) `PILOT_VIEW_PAGES`). No cookie, no id, no address kept
past the ten-minute rate limit. A visitor can say no on `/cookies` (one mark in their own browser), and a browser that
sends Global Privacy Control or Do Not Track is not counted.

No page loads a script of another company. Until 27 December 2026 Cloudflare's Web Analytics could count the public
pages, and its automatic setup, a switch in Cloudflare's dashboard, wrote Cloudflare's own script into every page on its way
to the browser, the pages where a person signs among them. Purser's own use of it is removed, and a page now leaves the
Worker marked `no-transform` ([src/lib/pageAsMade.ts](../../src/lib/pageAsMade.ts)), so nothing between here and the
browser may change it; [scripts/signing-pages-check.ts](../../scripts/signing-pages-check.ts) asks the live pages.

## The runner (`src/`)

The runner keeps its ledger in one SQLite file (`KIT11_DB`; schema in [src/db/schema.sql](../../src/db/schema.sql) and
[src/db/ledger.sql](../../src/db/ledger.sql)) and its documents in a folder. The company that runs it is the controller
and decides how long these are kept; the statutory seven years apply to the bookkeeping in it. Personal or financial data
is in these tables:

| Tables | What they hold | Category |
|---|---|---|
| `ap_invoices`, `ap_documents`, `ap_scan_readings`, `ap_corrections`, `ap_booking_changes`, `ap_paid_elsewhere`, `ap_hold_clearances`, `ap_codings`, `invoices`, `receivables`, `receipts` | Invoices received and sent, their readings and codings, money received (payer, reference) | Financial; personal for sole traders |
| `beneficiaries`, `payee_adds`, `payee_changes`, `payee_name_checks` | Suppliers' bank details (name, IBAN, BIC), changes to them and the bank's name check | Financial; personal for sole traders |
| `ledger_entries`, `ledger_lines`, `ledger_locks`, `stock_items`, `stock_moves` | The general ledger | Financial |
| `audit_log` | The hash-chained audit log | Financial audit evidence |
| `audit_blobs`, `audit_blob_keys` | Since 2 December: an agent's own words and a person's own message from new audit rows, sealed (AES-256-GCM) beside the chain, and their keys; the row carries the sealed bytes' SHA-256 | Personal (free text); erasable by `npm run audit:erase` ([crypto-shredding.md](crypto-shredding.md)) |
| `proposals`, `approvals`, `cosignatures`, `passkeys`, `passkey_assertions`, `passkey_enrolments`, `passkey_pending` | Payment proposals, who approved them (name or role), passkey public keys and signatures | Financial; personal (approver) |
| `transfers`, `fx_quotes`, `fx_conversions`, `executions`, `awx_batches`, `batch_lines`, `platform_fees`, `airwallex_events` | Payouts and currency conversions at Airwallex | Financial |
| `cards`, `card_transactions`, `card_money_events`, `card_disputes`, `task_cards`, `holds`, `velocity_events` | Agents' company cards (last four digits only) and their transactions (merchant, amount) | Financial |
| `sales`, `sale_settlements`, `mandates`, `refunds`, `disputes`, `dispute_decisions`, `chain_credits`, `quarantines`, `sweeps`, `upstream_purchases` | Agent-to-agent payments on the Alta testnet: payer and payee addresses, amounts, transaction hashes | Financial; wallet addresses can be personal data |
| `external_agents`, `principals`, `tap_agents` | Outside agents and their keys | Technical |

Records written to a public blockchain (Alta's testnet) cannot be deleted by anyone. Purser writes addresses, amounts and
hashes there, never a name or an e-mail address.

## Subprocessors the code calls

Only services the code actually calls with company data are listed. "Opt-in" means the company switches it on.

| Service | What it receives | When | Where in the code | Location |
|---|---|---|---|---|
| **Cloudflare** (Workers, D1, R2, Durable Objects, Queues, Email Routing, Email Sending, Workers Logs, Turnstile) | Everything Purser Cloud stores and every request; Purser Cloud's own e-mail ([below](#purser-clouds-own-e-mail)); the site's pilot requests | Always (Turnstile: the hands-on demo only) | [cloud/wrangler.jsonc](../../cloud/wrangler.jsonc), [cloud/src/worker.ts](../../cloud/src/worker.ts) | D1 created in the EU jurisdiction, with the documents in it while no R2 bucket is bound (a bucket is to be created there too); Durable Objects and logs not pinned, except each company engine made since 30 November, created in the EU jurisdiction ([cloud/src/engine/placement.ts](../../cloud/src/engine/placement.ts)) |
| **Anthropic** (Claude API) | Invoice text and documents to read, the agents' prompts; the security findings Sentinel Guard has it sort (the supplier, payment, agent or passkey they are about, never invoice text); on the public demo, a visitor's Ask Purser question and any file attached to it (not stored by Purser; the page says so under its input) | When an API key is set (runner: `KIT11_ANTHROPIC_API_KEY`; cloud engine: `ENGINE_CLAUDE=on`, on for the public demo). A pilot company's owner or CFO can turn it off for that company (`POST /v1/pilot/program/claude`, since 17 Dec 2026): then none of its invoice text or security findings go to Anthropic, and Purser's parser, checks and detectors do that work. Anthropic deletes what goes in and comes out within 30 days, except content its safety systems flag (up to 2 years) or what the law requires, and trains no model on it without permission ([its page](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data), read 22 December 2026); no zero data retention agreement is recorded | [src/claude/reader.ts](../../src/claude/reader.ts), [cloud/src/engine/claudeAccess.ts](../../cloud/src/engine/claudeAccess.ts) | United States |
| **Airwallex** | Suppliers' names and bank details (beneficiaries), payouts, conversions; the company's account opening | When a payment runs or an account opens | [src/airwallex/](../../src/airwallex/), [cloud/src/awxPlatform.ts](../../cloud/src/awxPlatform.ts) | Sandbox today |
| **Visa**, through Airwallex Airi | One agent purchase: merchant, amount, description (Purser never sees a card number) | An agent purchase in Airi | [src/airi/](../../src/airi/), [src/visa/](../../src/visa/) | Through Airwallex's sandbox |
| **Alta** (formerly Metal) | Agent-to-agent payments: addresses, amounts | Agent payments (x402) | [src/metal/](../../src/metal/) | Public testnet: written for good |
| **Moneybird**, **Exact Online**, **Xero**, **Intuit QuickBooks Online**, **Business Central**, **Odoo**, **T:0** | Invoices, suppliers and journal entries pushed to the company's own bookkeeping package | Opt-in | [src/erp/](../../src/erp/), [cloud/src/books/](../../cloud/src/books/), [src/accounting/t0.ts](../../src/accounting/t0.ts) | The provider's |
| **Resend** (e-mail) | An approval alert's e-mail address and message (amount, payee, link) | Only while `RESEND_API_KEY` and `ALERT_EMAIL_FROM` are set: then it carries Purser Cloud's e-mail in place of Cloudflare. An alert is opt-in (alert target) | [cloud/src/alerts.ts](../../cloud/src/alerts.ts) | United States |
| **Twilio** (WhatsApp) | An approval alert's phone number and message | Opt-in (alert target) | [cloud/src/alerts.ts](../../cloud/src/alerts.ts) | United States |
| **Slack**, **Microsoft Teams** | An approval alert's message, to the company's own incoming webhook | Opt-in (chat hook) | [cloud/src/chatHooks.ts](../../cloud/src/chatHooks.ts) | The provider's |
| **ntfy** | An approval alert's message (amount, payee, why it waits, the link), to the topic the company chose (ntfy.sh or its own server) | Opt-in (alert target) | [cloud/src/alerts.ts](../../cloud/src/alerts.ts) | The provider's, or the company's own server |
| **Google**, **Apple**, **Mozilla**, **Microsoft** (push messages) | The push address of the person's own browser or phone, and a message sealed to it that says how many payments wait: no amount, no supplier, no link | Opt-in (a person switches on push messages; which service it is depends on their browser) | [cloud/src/headless/push.ts](../../cloud/src/headless/push.ts) | The provider's |
| **Google**, **Microsoft**, **GitHub**, **Apple** (sign-in) | A sign-in request; Purser receives the account's subject and e-mail (GitHub: its id and @name) | Opt-in (a person links an account or accepts an invite with it) | [cloud/src/oidc.ts](../../cloud/src/oidc.ts) | The provider's |
| **Google Workspace**, **Microsoft 365** (Gmail, Drive, Sheets, Outlook, OneDrive) | The runner reads invoices from the company's mailbox or folder | Opt-in, runner only | [src/workplace/](../../src/workplace/), [src/vault/onedrive.ts](../../src/vault/onedrive.ts) | The provider's |

### Purser Cloud's own e-mail

Since 26 December 2026 Purser Cloud's e-mail goes out through Cloudflare's Email Sending
([cloud/src/mailOut.ts](../../cloud/src/mailOut.ts)), from `notices@purseragent.com`, with no key; through Resend while its
two settings are there. What it is: an alert to an address an owner filled in (a payment waits, what was signed, Sentinel
Guard's), a notice to a company's owners and CFO about who may sign in, approve or end something, the end of a pilot, and
the monthly report. Every subject and text passes the data-loss rule first
([src/lib/dlp.ts](../../src/lib/dlp.ts)): a whole account number leaves as its last four characters.

- **What Cloudflare gets:** the address, the subject and the text. Its documentation (read on 26 December 2026) shows sent
  mail in the domain's activity log, by default for a range of up to 30 days, and the whole message for about seven days
  where "Email preview" is on for the domain. Where that is stored is not documented there, so it is not pinned to the EU.
- **What Purser keeps:** that a mail was sent or not, with the address masked: an alert's in the company's security events, a
  notice's in the Worker's log (the company's event names the owners it was for, by id); a mark per
  notice (a hash of its key and the address, `rate_hits`) for 31 days, so none is sent twice; and the day's counts per
  company and per address, the address as a hash, for a day.
- **"Sent" means Cloudflare took it.** A mail that bounces later is not known to Purser. An address that bounced before is
  refused by Cloudflare the next time, and counts as not sent.

For what Purser itself decides (its own activities, not a company's data; 21 December 2026):

| Service | What it receives | When | Where in the code | Location |
|---|---|---|---|---|
| **ntfy**, **Telegram**, **CallMeBot** (WhatsApp), **Discord** | A pilot request's notice to Purser's owner: that there is one, its reference and the link to read it, nothing of the person (R10; since 22 December 2026) | Only the channels the owner set as Worker secrets | [worker/src/pilotDesk.ts](../../worker/src/pilotDesk.ts) | The provider's |
| **GitHub**, **Google**, **Microsoft** (pilot form sign-in) | The person's own sign-in at the provider they chose; Purser's Worker exchanges the one-time code and reads back the account's name and verified e-mail address, then drops the token. The provider is the source of that data (Art. 14), not a recipient of the request | Opt-in: the person clicks Continue with … | [worker/src/pilotSignin.ts](../../worker/src/pilotSignin.ts) | The provider's |
| **GitHub** (security reports) | A private vulnerability report and the reporter's account (R16) | When someone reports one there ([SECURITY.md](../../SECURITY.md)) | outside the product | not documented in this repository |
| **Cloudflare** (Email Routing), **Microsoft** (Outlook.com) | A message to `privacy@purseragent.com` or `security@purseragent.com`, routed to the owner's mailbox (R13, R16) | When someone writes | outside the product | The provider's |

Not subprocessors but the company's own accounts, which it sets itself: its key in AWS KMS or Google Cloud KMS
([byok.md](../security/byok.md)) and its own file store for an outside copy ([cloud/src/evidenceSink.ts](../../cloud/src/evidenceSink.ts)).

Not subprocessors of company data: ElevenLabs (used only by scripts that voice the demo film), GitHub (the code; and
the reports above), Sigstore (a release's evidence digest and signature; no company or personal data), Google Cloud KMS
for Purser's own anchor key (it signs hashes; no personal data reaches it).

The public [/privacy](../../src/redesign/privacy.ts) page lists the same services: every recipient of the record of
processing ([docs/compliance/gdpr.md](../compliance/gdpr.md)), 22 since 21 December 2026, read from the
[third-party register](../compliance/third-parties.json) where the page is built, with what each receives and where
(`test/privacy-page.test.ts` holds the page to the register).

The repository records no data processing agreement that Purser signed with any of these. For Anthropic, Cloudflare, Resend
and Twilio the [register](../compliance/third-parties.md#transfers-gdpr-chapter-v) records the transfer mechanism their own
terms name, with the day it was read (22 December 2026); for the rest none is recorded. Since that day a company's own
invoices are refused until its agreement is recorded and those rows are complete
([agreement-gate.md](../pilot/agreement-gate.md)). Since 29 December an upload of a test company also passes without the
agreement, once an owner of it ticked that Purser and Claude may read it; the rows must be complete all the same. **Not covered:** the public trial and the pilot in 5 minutes. Where
Purser switched them on, they take a visitor's own files with no recorded agreement, and Claude reads them (in the pilot
in 5 minutes the visitor can choose the reader without AI); the files are erased after 24 hours (the trial) or 7 days (the pilot in 5 minutes), unless a
legal hold keeps them. The owner must confirm the agreements, and list the subprocessors in
each company's agreement, before Purser holds real company data. A template agreement, with the
subprocessors from the register, is [docs/compliance/templates/dpa.md](../compliance/templates/dpa.md); the mechanism
each transfer would need is in [docs/compliance/transfers.md](../compliance/transfers.md). Everything only the owner can
do (the legal entity, the agreements, the transfer mechanisms, a zero-data-retention request to Anthropic, the sealing
key) is listed in [owner-checklist.md](owner-checklist.md).
