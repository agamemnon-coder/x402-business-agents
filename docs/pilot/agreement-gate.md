# The signed agreement comes before a company's own invoices

Since 22 December 2026 Purser Cloud takes in no invoice of a company's own until a person of the platform has recorded
the pilot agreement that company signed. One record per company, one check
([cloud/src/pilotAgreement.ts](../../cloud/src/pilotAgreement.ts) `requireOwnInvoicesOpen`), asked before a file is
stored or shown to a model.

The check says what is **recorded**. It does not say that an agreement or a transfer is lawful: a person and a lawyer do.

## Recording it

On the platform page, under the company: **Record the agreement**. Only a person signed in with their own admin passkey
can, and the passkey is asked for again. An admin key is refused, so no script or agent can do it.

| Field | What |
|---|---|
| `version` | The version printed on the signed text ([template](../compliance/templates/pilot-agreement.md)), e.g. `1.0` |
| `signed_on` | The day it was signed; not a day still to come |
| `signatory_name`, `signatory_role` | Who signed for the company, and their role |
| `confirmed: true` | Your checkbox: you have the signed agreement |

The signed file itself is not stored in Purser Cloud. A new record replaces the old one. The company's owners are told
the version and the day, and it is in the company's security events (`pilot.agreement_recorded`).

## What is refused until then

| Way in | Answer |
|---|---|
| Upload (`POST /v1/engine/documents`) | 403 `agreement_missing` |
| An invoice typed in (`POST /v1/sandbox/invoices`) | the same |
| The company's own AI (`POST /v1/ai/invoices`, `submit_invoice` over MCP) | the same |
| A supplier's agent (`POST /v1/a2a`) | "not taken"; the supplier is not told why |
| E-mail to the company's address | Bounced, nothing kept; the supplier is not told why. Gmail's forwarding code is still shown to the owner; that message is not stored |
| E-mail to the ask address | Set aside with the reason; the attachment is not read |
| E-mail that was already waiting | Not filed; the stored message stays until its retention takes it |
| The company's own runner (`POST /v1/sync` with a new invoice or file; `GET /v1/mail`) | 403 `agreement_missing`; nothing of that push is stored |
| Its own files: past payments, supplier list, back-test, bank statement | the same |
| Connecting its own Airwallex or bookkeeping (`/v1/connect/{provider}/start` and `/finish`) | the same |

## What stays open

Making the company, its keys and its people; practice invoices (`POST /v1/sandbox/generate`) and the made-up mailbox;
the pilot programme's practice invoices; reading and exporting everything already there; paying, rejecting and
cancelling what is already in.

## A company from before this check

It is treated the same: its own **new** invoices are refused until its agreement is recorded. Nothing it has is deleted,
hidden or stopped, and its connections stay. Refusing only new companies would leave open exactly those that already
send real invoices.

## The services that would touch the invoice

The same check asks the [third-party register](../compliance/third-parties.md#transfers-gdpr-chapter-v) whether the
transfer is recorded for each service that would touch the invoice: the company's name, country, legal basis, a link to
its own page and the day it was checked.

| Service | Asked |
|---|---|
| Cloudflare | Always |
| Anthropic | Unless the company turned Claude off |
| Amazon Bedrock | Only where this deployment uses it as Claude's second route, and Claude is on |
| Resend | When the company has an alert by e-mail |
| Twilio | When the company has an alert by WhatsApp |

A row that is not complete refuses with 403 `transfer_record_missing`, and the log names the missing parts. A check older
than a year is only a warning in the log.

## Not asked here

- **The public trial (`/try`) and the pilot in 5 minutes.** Their companies have their own terms and are erased by their
  own clock.
- **Ask Purser's public box** (`POST /v1/ask`): a file attached to a question is read for that answer and not kept; it
  belongs to no company.
- **Airwallex, Slack, Teams, ntfy.** The sandbox receives a payee's name once a payment is sent; Airwallex's transfer row
  is still open in the register. Slack, Teams and ntfy get an alert only at an address the company chose itself.

## How long it is kept

Until 31 December of the seventh year after it was recorded, and as long as the company is open; then the daily job
deletes it (`pruneAgreements`; [retention](../privacy/retention.md)). It is in the company's export.

Tests: [test/pilot-agreement.test.ts](../../test/pilot-agreement.test.ts).
