# Two made-up people, followed everywhere

> **An engineering record, not legal advice.** On 24 December 2026 one made-up employee (the CFO of a made-up company,
> who signs one payment) and one made-up supplier contact (printed on an invoice, in the mail that brought it, in the
> file's name, on file for a call-back) were followed through a whole **local copy** of Purser Cloud: every row of every
> table, every object as stored and as opened, every log line. It was not run on the deployed service. The test does it
> again on every run: [test/privacy-trace.test.ts](../../test/privacy-trace.test.ts). It fails when a name stays in a
> place this page does not have.

## What each may ask, and what happened

| Asked | The employee | The supplier's contact |
|---|---|---|
| **A copy** | `GET /v1/me/data`. It lacked the alerts to their own address, their push devices, the API keys they made and the feedback they sent; since 24 December it has them. The company's books that name them come from an owner | An owner makes it: `GET /v1/engine/supplier-contacts/{id}/export`, found by the number or address, not by the name |
| **A correction** | `POST /v1/me/name`, or an owner. The label of an API key keeps what was typed: a person needs only the right to read to change their own name, so it changes no key | There is no route that changes a contact: an owner adds the right one and erases the wrong one. The invoice is not changed |
| **An erasure** | `POST /v1/users/{id}/erase`. The body of a change a key had proposed kept the name and e-mail address, and the feedback they had sent stayed; since 24 December both go, one still waiting is refused and every owner is told. A key they made loses their name from its label; a label someone else typed stays, and its key is named to the owner | `POST /v1/engine/supplier-contacts/{id}/erase`. It answered "no invoice carries this address" while one printed it; since 24 December it names that invoice, and says that the e-mails are kept |

## What stays after the erasure

| Who | Where | Why |
|---|---|---|
| employee | `d1 audit_rows.payload_json` | who approved a payment: a hash-chained audit row, kept with the books |
| employee | `d1 api_keys.name` | the label an owner typed for a key of the company, never rewritten; the erasure names the key to the owner when it holds the name the person has then |
| employee | `engine approvals.approver` | who signed the payment, beside the hash of the terms their passkey signed |
| employee | `engine audit_log.payload_json` | the same audit rows, in the engine that wrote them |
| employee | `engine money_steps.origin_json` | who set a payment's step in motion: the record that it is never sent twice |
| employee | `engine transfers.origin_json` | who set the transfer in motion, kept with the payment |
| contact | `d1 audit_rows.payload_json` | the file's name in the audit row of its arrival (hash-chained) |
| contact | `d1 documents.filename` | the file's name, as the company named it: the invoice is bookkeeping |
| contact | `engine ap_documents.filename` | the same file's name, in the engine |
| contact | `engine ap_documents.meta_json` | what the invoice prints (digits and addresses), read to refuse a call-back number copied from the bill itself |
| contact | `engine audit_log.payload_json` | the same audit row, in the engine that wrote it |
| contact | `opened docs` | the invoice itself: bookkeeping, encrypted with the company's own key |
| contact | `opened mail` | the e-mail that brought it, as received; encrypted with the company's own key |
| contact | `opened vault` | the same invoice in the company's archive; encrypted with the company's own key |

**How long.** While the company uses Purser. After it leaves: 30 days, then the purge; the test finds neither person
anywhere after it. Only on the company's own written instruction are its books kept until 31 December of the seventh
year. The seven years are the company's duty, not Purser's:
[Article 52(4) AWR](https://wetten.overheid.nl/BWBR0002320/) and
[Article 2:10(3) BW](https://wetten.overheid.nl/BWBR0003045/). The site could not be reached on 24 December 2026, so these
two articles were not read at the source for this page. Whether a name in a record of who approved a payment
belongs to what must be kept is a question for the lawyer ([below](#for-the-lawyer)).

## How a person is recognised

By their id or their e-mail address, never by a name alone: another person can have the same name. "Jan" is not "Jan
Jansen", a person called "read" is in no key's list of rights, and a proposal with their name but not their e-mail
address stays as it is. The price: a label such as "laptop of Jan" that somebody else typed stays until the company is purged. The
erasure's answer, its record and a notice to every owner name those keys (`key_names_to_check`) and the proposals with the same name
(`changes_to_check`), for the name the person has at that moment: after a corrected name, a label with the old one is
not found. There is no route yet that changes a label.

## Where a local copy cannot look

- **What a colleague typed.** A note about an invoice, or another person's feedback, may name anyone. The erasure does not
  search what others wrote: an owner looks, and corrects it.
- **Backups.** Cloudflare can put the database and the engines back to any minute of the past 30 days. An erased person
  is in there until those days are over. After a restore the erasures since are done again:
  `npm run cloud:time-travel -- restore` reads them and prints them, by id, before it restores
  ([backup-and-restore.md](../ops/backup-and-restore.md)).
- **What was sent out.** A model call carries the text of the invoice, the contact's name with it, to Anthropic; since
  25 December without their e-mail address, and without a phone number written with its country code (+31 …). A scan goes as a picture, whole. Nothing of the employee. An e-mail alert is in the mailbox it went to.
- **Cloudflare's own logs.** Purser's log lines held neither person. What Cloudflare adds to them is in its dashboard.
- **A company's own export.** Once downloaded it is the company's.

## For the lawyer

1. May the name of someone who approved a payment stay in the audit record after their erasure, as part of the
   bookkeeping (GDPR Art. 17(3)(b)), or must it become a pseudonym?
2. Must the e-mail that brought an invoice be kept, or only the invoice?
3. Is a contact person's name in the name of a file part of the bookkeeping?
