# The signed agreement comes before a company's own invoices

Since 22 December 2026 Purser Cloud takes in no invoice of a company's own until a person of the platform has recorded
the pilot agreement that company signed. One record per company, one check
([cloud/src/pilotAgreement.ts](../../cloud/src/pilotAgreement.ts) `requireOwnInvoicesOpen`), asked before a file is
stored or shown to a model.

**One exception, since 29 December 2026:** an invoice that a signed-in person of a test company uploads in the portal, once
an owner has ticked that Purser and Claude may read it: [the second door](#the-second-door-a-tick-at-the-upload). The owner of
Purser decided this for the pilots. For every other way in this page holds as it did.

The check says what is **recorded**. It does not say that an agreement or a transfer is lawful, and no record says that
a lawyer read any of these texts.

## What it asks, in this order

Each missing part refuses by itself, with its own code and words. Practice invoices always work.

| Code (403) | What is missing | Who acts |
|---|---|---|
| `agreement_missing` | The signed agreement is not recorded | The company sends it, Purser records it |
| `agreement_withdrawn` | The record was withdrawn | Purser and the company |
| `agreement_draft` | The text that was signed is a draft or has open notes for a lawyer, or its texts are not on record | Purser finishes the text and has it signed |
| `leak_contact_missing` | Nobody is on record to call at the company when data may have leaked | The company gives a name, an e-mail address and a phone number |
| `subprocessor_agreement_missing` | Purser's own agreement with one of the services an invoice can reach is not recorded; the answer names the service | Purser |
| `transfer_record_missing` | The transfer to a service that would touch the invoice is not recorded in full | Purser |

## The second door: a tick at the upload

On **Your own invoice** (`#/own`), above the button: *"Purser and Claude (AI by Anthropic) may read this invoice to check it. I
may share it."* It is never ticked beforehand. Not ticked, the invoice is only tested and the file stays on the device. Ticked,
the button hands the file in: `POST /v1/company/own-read` keeps the permission, then `POST /v1/engine/documents` takes the file.
The permission also counts for the next invoices, and the page says so, with the day it was given and **Withdraw**.

**What it is.** A permission and an instruction of the company, given by one of its owners in person. **What it is not:** a
signed agreement, or a data processing agreement as GDPR Art. 28(3) asks for. It does not say that this is enough in law, and no lawyer
read it. The signed agreement is still the way to work with real invoices; this lets a pilot see Purser read one of its own.

What the upload asks, in this order ([cloud/src/ownReadConsent.ts](../../cloud/src/ownReadConsent.ts) `requireOwnUploadOpen`),
each time, before a byte is stored or shown to a model, and once more right before the engine takes the file:

1. Is the agreement on record and everything of the table above with it? Then the file goes in as before.
2. Is this a person, signed in with their own passkey, who may bring in invoices? Never a key, an agent, a linked account or a
   look around with the pilot key.
3. Is it a test company (sandbox) that is open? Never an ordinary company, the demo or a trial.
4. Was its signed agreement withdrawn? Then no: a tick does not open what Purser closed (`agreement_withdrawn`).
5. Does the third-party register record the transfer to each service that would touch the invoice? If not, no
   (`transfer_record_missing`), exactly as in [the services below](#the-services-that-would-touch-the-invoice).
6. Is there a permission that is not withdrawn, of today's text, by somebody who is an owner of the company now?

After that come the pilot's end, its number of invoices, the storage and the malware scan, as for every file. The platform
freeze stops it before all of this. Whoever has no permission gets `agreement_missing`, as before.

**Not asked:** whom to call after a leak, and whether Purser's own agreement with each service is on record. In their place the
words that are ticked name the services: Cloudflare stores the invoice, Claude of Anthropic reads it in the United States, and an
alert with the supplier and the amount goes by Cloudflare, Resend or Twilio. They link to the privacy statement, the data processing
agreement and the list of every service.

**What is kept** (`own_read_consents`): the company, who ticked, when, the language, the version of the text and its SHA-256,
and when and by whom it was withdrawn. The hash comes from the code (`OWN_READ_HASHES`), never from the request; a request with a hash is
refused. Two security events say it: `own_read.consent_given` and `own_read.consent_withdrawn`. No word of an invoice is in any of it. It
is in the company's export and in the person's own file, and goes with the company's data. A restored company starts without one.

**Changing its words.** Raise the version in `OWN_READ_TEXT` and add the new hashes; an older entry is never edited. Everyone is asked again.

**Withdrawing it.** One press, on the same page or in Settings under Company details, by any owner. It ends the permission of the whole company,
whoever gave it, and works under the platform freeze. No new invoice comes in this way from that moment. What is already in
stays, and what is said under [what goes to a model later](#what-goes-to-a-model-later) holds for it too.

**What it does not open:** e-mail, API keys, the company's own AI, a supplier's agent, asks, bank statements, imports, connections, letting in a
file the scan refused, reading an invoice again, and Ask Purser over the company's own books with a model. What comes after an upload is
the same as ever: a real account is never paid in the pilot, each read by Claude counts, and above the limit an owner or the CFO signs.

## Recording it

On the platform page, under the company: **Record the agreement**. Only a person signed in with their own admin passkey
can, and the passkey is asked for again. An admin key alone is refused.

**This holds once every admin has a passkey.** An admin registers their first passkey with their admin key. Until they
have, whoever holds that key can register one in software, sign in with it and record an agreement; a script can too. So
register the passkey as soon as the key is made. The admin key must have every scope; one with only `tenants` can make a
company and gets 403 here.

| Field | What |
|---|---|
| `version` | The version printed on the signed text ([template](../compliance/templates/pilot-agreement.md)), e.g. `0.2`. A version that is not in [binding-texts.json](../compliance/binding-texts.json) is refused (400 `agreement_version`) |
| `language` | `en` or `nl`: the language of the text they signed |
| `signed_on` | The day it was signed; not a day still to come |
| `signatory_name`, `signatory_role` | Who signed for the company, and their role |
| `leak_contact` | `{ name, email, phone }`: whom Purser calls at the company when its data may have leaked. Record the agreement again to change it |
| `confirmed: true` | Your checkbox: you have the signed agreement |

With it the record keeps the SHA-256 of each text accepted with that version: the pilot agreement, the data processing
agreement (its Annex B), the terms, the acceptable use policy and the service level statement, in that language. Purser
takes the hashes from the committed file [binding-texts.json](../compliance/binding-texts.json), never from the request: a
hash sent along is refused. They are hashes of the text as Purser's page shows it, before the parties' own details are
filled in, not of the file that was signed: whether that file has this text is what the person ticks. A record from
before 24 December 2026 has no language and no hashes, and says so.

**Changing one of these texts.** Raise its version and the pilot agreement's, in both languages, and add an entry to the
file. A text that changed under the same number fails [the test](../../test/binding-texts.test.ts). The test works out
only today's texts again: an entry of an older version is never edited, which a person checks in the pull request.

The signed file itself is not stored in Purser Cloud. A new record replaces the old one. The company's owners are told
the version and the day, and it is, with the language, in the company's security events (`pilot.agreement_recorded`).

**Whom to call.** The platform admin reads all contacts in one list, on the platform page (**Whom to call about a data leak**)
or with `GET /v1/admin/leak-contacts`, after a fresh passkey check; it works under the platform freeze. A company with
nobody on record is in the list too. The contact is in no event, notice or log, is in the company's own export, and is
deleted with the company's data.

**Withdrawing it.** Under the company: **Withdraw** (`POST /v1/admin/tenants/{id}/agreement/withdraw`), the same person with
the same fresh passkey check. It only stops new invoices of the company's own. It deletes nothing, stops no payment and
leaves practice invoices alone. The owners are told, and it is in the security events (`pilot.agreement_withdrawn`). Only
a new record opens the way in again, also one made to change the contact. It works under the platform freeze; recording
waits. When a colleague made a new record at the same moment nothing is withdrawn, and the answer says so.

**A draft opens nothing.** [binding-texts.json](../compliance/binding-texts.json) says per text whether its document
control calls it a draft (`draft`) and how many notes marked *Counsel: open* it still has (`counsel_open`); the test
holds both to the text. Version 0.2 has drafts and open notes in both languages, so it can be recorded, and still no real
invoice comes in. When the text is final
it gets a new version number, the company signs that version, and you record it: a record keeps the marks of its own day.

## What is refused until then

| Way in | Answer |
|---|---|
| Upload (`POST /v1/engine/documents`) | 403 `agreement_missing`, unless [a person uploads it with an owner's tick](#the-second-door-a-tick-at-the-upload) |
| An invoice typed in as its own (`POST /v1/sandbox/invoices` without `made_up`) | the same. One the person marks as made up is a practice invoice and is taken |
| The company's own AI (`POST /v1/ai/invoices`, `submit_invoice` over MCP) | the same |
| A supplier's agent (`POST /v1/a2a`) | "not taken"; the supplier is not told why. The invoice itself is not stored; the task's row stays, with the invoice number, the document's hash and the reason, for the company only. A task whose first try ended halfway stays "submitted" |
| E-mail to the company's address | Bounced, nothing kept; the supplier is not told why. Gmail's forwarding code is still shown to the owner; that message is not stored, a code already shown is not noted twice, and each counts against the company's daily mail quota |
| E-mail to the ask address (`company+asks@`) | Bounced, as above. The ask mailbox itself (`receiveAskMail`) is not connected to any address yet; its code asks the same check, sets the mail aside with the reason and does not read the attachment |
| E-mail that was already waiting | Not filed yet: it stays waiting, and the daily job hands it in once the agreement is recorded |
| An ask with an invoice's own terms, from an AI or an integration (`POST /v1/headless/asks` with `extracted`, `propose_payment` with `extracted` on `/mcp/headless`) | 403 `agreement_missing`; over MCP a refusal with the same code. No ask is stored |
| An ask for a new supplier with its bank account (`POST /v1/headless/asks` kind `supplier`, `add_supplier` on `/mcp/headless`) | the same |
| A merchant's checkout as an ask (`POST /v1/headless/acp/checkout-sessions`) | the same |
| The company's own runner (`POST /v1/sync` with a new invoice or file, or with another supplier, number, currency, amount or file for an invoice already here; `GET /v1/mail`) | 403 `agreement_missing`; nothing of that push is stored |
| Its own files: past payments, supplier list, back-test | the same |
| A bank statement (`POST /v1/engine/bank-statements`) | the same, unless Purser already made a bank file for the company: see below |
| Connecting its own Airwallex or bookkeeping (`/v1/connect/{provider}/start` and `/finish`) | the same |

## What stays open

Making the company, its keys and its people; practice invoices (`POST /v1/sandbox/generate`), invoices
marked as made up (`POST /v1/sandbox/invoices` with `made_up`) and the made-up mailbox; a test of an invoice of their own
(`#/own`), which reads the PDF on their device and, without the tick, sends four values with a made-up supplier and a test account,
never the file, the supplier's name, the number or the account;
the pilot programme's practice invoices; reading and exporting everything already there; paying, rejecting and
cancelling what is already in. An ask that names an invoice already here, or that brings none (a limit, a rule, the
emergency stop), is taken too.

**A bank statement for a payment that was already filed.** A payment from the company's own bank is a file, and only the
bank's statement says what became of it. So a company for which Purser made such a file can bring its statement in, also
to hear later that the bank sent the money back. The statement's other lines are recorded with it, as always.

The company reads it before its first refusal: beside its mail address (the first page after making the passkey, the
pilot page, Settings), on Invoices and on the start card, with the reason. `GET /v1/me` says it as `own_invoices`: `open`,
or one of the codes above. `own_read` says whether an owner ticked, and whether this person may.

## A company from before this check

It is treated the same: its own **new** invoices are refused until its agreement is recorded. Nothing it has is deleted,
or hidden, and its connections stay. Refusing only new companies would leave open exactly those that already
send real invoices.

**A connection that ends does not come back by itself.** When the provider ends it (the access expired or was refused),
connecting again needs `start` and `finish`, and both wait for the agreement. Where payments go through the company's own
Airwallex connection, paying what is already in then waits too.

**One thing does stop with it: the runner's copy.** The company's own runner sends new files first and then all its
invoices together with the payments, the books and the audit log ([src/cloudsync/client.ts](../../src/cloudsync/client.ts)
`batchesFor`). So from the first new invoice on that computer, every push is refused, and Purser Cloud's copy of the payment
statuses, the books and the audit log stands still until the agreement is recorded. The next push then brings it all.
While the runner holds nothing new, its pushes go through.

**Its payments there go on.** After such a refusal the push still does two things, and then ends with the refusal as an
error: it sends the runner's health report (alert codes, no words), and it fetches a fresh account binding where the
company pays from an Airwallex account through Purser. That binding holds for an hour, and without a fresh one the runner
pays nothing. So what was signed can be paid as long as the runner keeps pushing. Nothing is lost on the company's own
computer. A runner from before 22 December 2026 stops at the refusal and needs this version. The
runner is always told `agreement_missing` (or `transfer_record_missing`), which every version since knows, with the real
reason in the words and in `gate_code`.

A push that goes through is not looked at further. While the check is closed, these are still stored from the company's
own runner (its `sync` key, nobody else's):

- for an invoice already here with the same supplier, number, currency, total and file: another due date, and another
  body (its lines, the last digits of its account, Purser's findings);
- new or changed suppliers, payments, transactions, ledger entries and audit rows, also when they name a supplier not seen
  before;
- the three summaries that ride along: cash, forecast, currencies and what customers owe (`money_loop`), who may pay what
  (`authority_map`) and the compliance evidence in short (`compliance`).

They are left open because the same push carries the status of what was already paid.

## What goes to a model later

**Ask Purser over the company's own books** (`POST /v1/ask/company`) asks the same check. While it is closed no model is
asked and none of the company's records is sent: code answers from the company's own records, without a model. This also holds
for practice invoices, because a question can reach every record. The company's own pages show everything as before.

These are not asked, and can send an invoice that is **already in** to Claude, unless the company turned Claude off:

- paying it: the Payer agent looks at the payment before it goes to the CFO;
- a reading that was cut short: the engine reads that document again by itself, a few times at most;
- a supplier's agent asking after its own invoice (`tasks/get`, `invoice_status`, the same message again over A2A), when
  the document was filed and the reading never finished;
- a person ending a hold on it (a possible copy, a possible duplicate, a reason they cleared): Claude may write the short
  note beside the invoice.

Reading a document again when a person asks for it (`POST /v1/engine/invoices/{id}/read-again`) does ask the check;
typing what the document says does not, because nothing is sent.

## Purser's own agreements

The [data processing agreement](../compliance/templates/dpa.md#annex-iii-subprocessors) promises the company that Purser
has an agreement with each subprocessor it names. Real invoices wait until **every one that an invoice, its text or its
payer and payee can reach** is on record: who it is with, which document, its date, and who read it. A service that would
touch the invoice and is not in the annex (Amazon Bedrock, where it is switched on) needs one too. Nothing recorded means
practice invoices only.

On the platform page: **Purser's agreements with its services** (`GET /v1/admin/subprocessor-agreements`, `POST
/v1/admin/subprocessor-agreements/{id}`), by a person with a fresh passkey check, as for the pilot agreement. One that ends
is withdrawn there; if an invoice can reach that service, the way in closes for every company until a new one is recorded.
An upload in the portal of a sandbox company whose owner ticked the second door stays open: that text names the service itself.

The annex names 22 services; the way in asks for 18. Four are on the list and are not asked for, because no invoice
reaches them: Apple (it signs a person in, and carries an encrypted push), and Telegram, CallMeBot and Discord (notices to
Purser's owner). GitHub is asked for: once the nightly backup is switched on, its machines export the database. [src/compliance/dpaSubprocessors.ts](../../src/compliance/dpaSubprocessors.ts) says yes or no for each
service, and why. A test refuses a "no" for a service that the [record of processing](../compliance/gdpr.md) lists as
receiving the data of an invoice, a payment or its approval, and fails when a new file in the code reaches one of the
four. The promise in the agreement covers all 22 all the same: the
other four need their agreement too, only the way in does not wait for them. The record does not say that an agreement is
sufficient.

## The services that would touch the invoice

The same check asks the [third-party register](../compliance/third-parties.md#transfers-gdpr-chapter-v) whether the
transfer is recorded for each service that would touch the invoice: the company's name, country, legal basis, a link to
its own page and the day it was checked.

| Service | Asked |
|---|---|
| Cloudflare | Always |
| Anthropic | Unless the company turned Claude off |
| Amazon Bedrock | Only where this deployment uses it as Claude's second route, and Claude is on |
| Resend | When the company has an alert by e-mail and this deployment sends through Resend (else Cloudflare does, above) |
| Twilio | When the company has an alert by WhatsApp |

A row that is not complete refuses with 403 `transfer_record_missing`, and the log names the missing parts. So does a row
that contradicts itself: "not listed" on the EU-US Data Privacy Framework, with that framework as its only legal basis. A
check older than a year is only a warning in the log.

## Not asked here

- **A made-up company of the separate sandbox on Azure** ([azure.md](../azure.md#the-parts), 30 December 2026). There Microsoft keeps the data and no agreement names
  Microsoft, so the gate is closed for every company, whatever is on record. It opens only for a company that the owner of that sandbox named as made up, and only
  when it is a sandbox company, which takes test account numbers alone. On Purser Cloud itself there is no such list, and nothing changed.
- **The public trial (`/try`) and the pilot in 5 minutes.** This is an exception, not a second agreement. The pilot in 5
  minutes, when its switch `pilot_five` is on, takes a visitor's own PDFs, and Claude reads them unless the visitor chose
  the reader without AI. The trial takes a visitor's own file only while its switch `own_upload` is on. No agreement is
  recorded for either. Terms are asked for only while the site has `PURSER_LEGAL_ENTITY`; without it the visitor
  accepts none, and `/terms` answers 404. The files are erased after 24 hours (the trial) or 7 days (the pilot in 5
  minutes), or sooner when the visitor asks; a legal hold keeps them. Whether real invoices may go in there is the owner's
  decision.
- **An agent's own purchase** (`agent_spend_check` over A2A): the amount and the shop an agent with a passport asks to pay.
  It is a purchase to approve, not a supplier's invoice.
- **Ask Purser's public box** (`POST /v1/ask`): a file attached to a question is read for that answer and not kept; it
  belongs to no company.
- **Airwallex, Slack, Teams, ntfy.** The sandbox receives a payee's name once a payment is sent; Airwallex's transfer row
  is still open in the register. Slack, Teams and ntfy get an alert only at an address the company chose itself.

## How long it is kept

Until 31 December of the seventh year after it was recorded, and as long as the company is open; then the daily job
deletes it (`pruneAgreements`; [retention](../privacy/retention.md)). It is in the company's export.

Tests: [test/pilot-agreement.test.ts](../../test/pilot-agreement.test.ts), [test/own-read-consent.test.ts](../../test/own-read-consent.test.ts), [test/binding-texts.test.ts](../../test/binding-texts.test.ts), [test/ask-company.test.ts](../../test/ask-company.test.ts) and
[test/cloud-bank-statements.test.ts](../../test/cloud-bank-statements.test.ts).
