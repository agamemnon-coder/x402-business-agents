# Answering a request about a person's data (GDPR Arts. 12 to 22)

> **An engineering inventory, not legal advice.** Test money only. How Purser answers a person who asks what it holds
> about them, or asks for a correction, an erasure, a copy to take elsewhere, a restriction or to object, and what the
> product does for each right. Written 21 December 2026; review by 21 June 2027, or when a route or a period changes.
> Points that need a lawyer are marked **Counsel: open**.

## Who answers

| The data is | Controller | Who answers the person |
|---|---|---|
| A pilot request, a privacy or security message, the website's logs, the demo, Ask Purser, the platform's security log (R6, R8, R10 to R18 of [gdpr.md](../compliance/gdpr.md)) | Purser (the eenmanszaak, KvK 99470160; its owner in person) | Purser, at `privacy@purseragent.com` |
| A company's own records in Purser Cloud: its people, its suppliers, its books (R1 to R5, R7, R9, R20, R21) | The company that uses Purser | The company. Purser is its processor: it passes the request on and helps (the [DPA template](../compliance/templates/dpa.md), Art. 28(3)(e)) |

A request that reaches Purser about a company's data is forwarded to that company within **3 working days**, with
nothing added, and the person is told who will answer (proposed period; the DPA template's own clause governs once
signed). Purser does not answer it for the company.

## The steps

1. **Log it** in the register below the day it arrives: the date, the right asked, the channel. Nothing more about the
   person than the request itself.
2. **Check who asks**, with what Purser already holds, never by collecting more ([data-request-identity.md](data-request-identity.md)):
   - signed in to Purser Cloud with a passkey: nothing more is needed; the person can do most of it themselves (below);
   - not signed in: Purser answers only to the e-mail address already on file (the pilot request's, the account's) and
     asks the person to confirm from it. No ID document is asked for;
   - someone else's data (a supplier contact on an invoice): to the company that controls it.
   A request Purser cannot tie to a person it holds is answered with that: "we hold nothing we can tie to you".
3. **Answer within one month** of receipt (Art. 12(3)). If it is complex or one of many, Purser may take two more
   months, and says so, with why, within the first month. Free of charge; a manifestly unfounded or excessive request
   may be refused with the reason (Art. 12(5)), and the person told they may complain to the Autoriteit Persoonsgegevens.
4. **Do it**, with the routes below, and tell anyone Purser shared the data with of a correction or erasure where that
   is possible (Art. 19): for a pilot request, the copies in the owner's own channels are deleted by hand.
   After an erasure in Purser Cloud every owner gets a notice (`person.name_left`) when an API key's label or a proposed
   change still holds the name. An owner looks at each one before the person is answered, and the answer says what stays.
5. **Close it** in the register: what was done and the date. Kept until answered and a year after (R13, proposed; the
   owner to confirm), to show it was answered.

## What the product does for each right

| Right | Pilot requests (Purser controls) | Purser Cloud (the company controls) |
|---|---|---|
| **Access** (Art. 15) | `POST /api/pilot-requests/subject` with `{ "action": "export", "email": "…" }` (or `"reference"`), behind the inbox key: every request for that address, its optional fields, status, sign-in provider, sample invoice's name and hash (the file itself from `/api/pilot-requests/invoice?ref=`), and when it will be deleted ([worker/src/pilotDesk.ts](../../worker/src/pilotDesk.ts)) | The person: `GET /v1/me/data`, a JSON download of everything the cloud holds with their name on it ([cloud/src/personData.ts](../../cloud/src/personData.ts), since 24 December whole: account, access, linked accounts, passkeys (ids and dates), sessions, their devices and alert addresses, invites, keys and delegations, feedback, what they did and what others did to their account. A colleague's whole name, address or id is taken out of every text in it. What the person typed may still name someone in another way, such as a first name alone: the file says so (`own_words`), and the owner reads those words before giving the file (Art. 15(4))), with why, who receives it, how long and their rights (Art. 15(1)). For someone who left, or who asks the company: an owner, `GET /v1/users/{id}/data`, with a fresh passkey assertion; every owner is told. The company's books: an owner's export (`GET /v1/export`, `POST /v1/export/staged`) ([cloud/src/privacy.ts](../../cloud/src/privacy.ts)) |
| **Rectification** (Art. 16) | The same route with `{ "action": "correct", "reference": "…", "correct": { "email": "…" } }`: the fields named, on that one request, each held to the form's own rules (`null` takes an optional one out). It takes the inbox key itself, never the relay token. The company's record and the Growth desk keep their own copy, corrected there (24 December 2026) | The person corrects their name (`POST /v1/me/name`) and language (`POST /v1/me/language`); an owner corrects a name or e-mail address (`POST /v1/users/{id}/profile`: a signed-in owner with a fresh passkey check for this change, never a key; every owner and the old address are told, because security notices go to that address). A supplier's bank details only through the payee-change procedure, so a "correction" cannot be a fraud ([src/policy/payeeChange.ts](../../src/policy/payeeChange.ts)) |
| **Erasure** (Art. 17) | The same route with `"action": "erase"`: the request and every row beside it (status, optional fields, sign-in provider, sample invoice, duplicate key), at once. By address also the person's lead and their part of the company's record; the answer says what stays there and may name them (`records_stay`, `second_person_look`), for the owner to read ([data-inventory.md](data-inventory.md#the-company-desk-the-sites-worker)). That takes the inbox key itself, never the relay token. By reference only the request goes. Otherwise deleted after 12 months, a sample invoice and its file name after 90 days. Cloudflare can restore the store to a moment in the past 30 days: [what that means](retention.md#what-is-not-minimised-and-why) | `POST /v1/users/{id}/erase`: the name becomes a pseudonym; e-mail, passkeys, sessions, linked accounts, keys and the person's own e-mail alert targets go at once. The books stay while the company uses Purser, then 30 days after it leaves, or seven years only if it asks for an archive (Art. 17(3)(b); [retention.md](retention.md)). A company leaves by `POST /v1/offboarding` |
| **Restriction** (Art. 18) | The owner marks the request `done` and does not use it while the question is checked; erasure on request | An owner deactivates the person (`POST /v1/users/{id}/deactivate`): no sign-in, nothing deleted; a legal hold keeps records unchanged (`legal_holds`). Neither stops the use of one person's data inside the company's books: there is no switch for that, and the company decides case by case |
| **Portability** (Art. 20) | The export above is JSON | `GET /v1/me/data` (JSON); the company's export (JSON and CSV) |
| **Objection** (Art. 21) | Not on Art. 6(1)(f): a pilot request rests on (b). The person can withdraw it: erasure | For Purser's own activities on (f) (R6, R8, R11, R12, R14, R16), Purser stops unless its grounds override or it needs the data for a legal claim; for a message from Purser (R18) always, at once: *They said stop* on the Growth desk or the company's record ([data-inventory.md](data-inventory.md#the-growth-desk-the-sites-worker)); for the company's data, the company decides |
| **No automated decision** (Art. 22) | No model reads a pilot request | No decision about a person is made by a model ([ai-policy.md](../compliance/ai-policy.md)) |

Every one of these reads and writes one company's or one pilot request's rows only; the tests hold the refusal as well
as the success: another company's people are never read or changed, another person's request is never returned
(`test/cloud-subject-rights.test.ts`, `test/pilot-subject-rights.test.ts`), and erasure under a legal hold is refused
(`test/cloud-legal-hold.test.ts`).

### The invoices that name a person (24 December 2026)

Someone who is on a company's invoices (a sole trader, a contact person) may ask which. In the portal, Records, Your
data, an owner fills in a name, an e-mail address or an IBAN (`POST /v1/engine/person-search`) and gets the numbers of
the invoices that name them ([src/ap/personSearch.ts](../../src/ap/personSearch.ts)). What the answer is worth depends on
where it looked, so the page and the API say it with every answer:

- **Looked at**: the text of each invoice (a PDF's text, also what a page hides, its notes, form fields, links, what a stamp or a
  signature draws on it, and the file's own details; every value of an e-invoice, however it is written; a scan's text as Purser read it), what was read and noted of it, the name of the file, and the sender and the subject of the e-mail it came in.
- **Not looked at**: the rest of that e-mail, words inside a picture, and e-mails that became no invoice. Ask the owner to look there when the person says they wrote.
- **Listed as not read whole** (`not_opened`): a file that does not open or parse, a file with another file inside it (a PDF or an
  e-invoice), a locked PDF, a page or a stamp that is only a picture or a drawing, a scan without a text or with one cut short, a page that hides
  text, a font that does not say which letters it shows (the page looks right, the text is nonsense). Nothing is known of those: open them and look.
- **Spelling**: whole words, whatever the case and accents, also spaced out or broken off at a line's end, and with any
  apostrophe or none ("van 't Hof", "van ’t Hof"). "Hofstra, Marieke" is not found by "Marieke Hofstra": search
  the last name too.

A PDF can also show a name that its text does not hold, and no code can tell. So with nothing found the answer says only:
"Not found in the text Purser can read. Purser can miss a name. Before you answer this person, open the invoices of the
supplier they work for and look yourself." Do that, and never write to the person that no invoice names them on this
search alone. The words are in one place, `NOT_FOUND` in [src/lib/personSearch.ts](../../src/lib/personSearch.ts), for
the page, the API (`not_found`) and the download of a contact person's data. The invoices are searched in parts; the page goes on until all were looked
at and says so when it was cut off. The answer says why the invoices stay: the company must keep its books (Article 52 lid
4 AWR), so they are not erased (Article 17(3)(b)). The security events say that a search was made, never what was asked.
Tests: `test/cloud-person-data.test.ts`, `test/person-search.test.ts`, `test/console-governance.test.ts`.

### A supplier's contact person (22 December 2026)

A number or address an owner keeps for a supplier's call-back (`supplier_contacts` in the company's engine) belongs to
the company's data; the company answers. In the portal, Records, Your data: **Their data** downloads every row with that
number or address at any supplier, where each came from (`source_ref`), the call-backs naming them, and the invoices whose
text as Purser read it carries them (`found_in`, encrypted texts opened to look; `found_stopped` when it stopped at 200, `not_opened` for those that did
not open); **Erase** (an owner, fresh passkey)
blanks those rows in place. A phone number and an e-mail address are separate rows, each erased on its own; two numbers
with the same last nine digits but another country are two people (`+31 (0)113` is `+31 113`); a number without its
country, on file with two countries, is refused with the question which one. Refused, with the reason, while a signed call-back
names them (its outcome covers the number's hash and is checked again before every payment to that account) and while a
legal hold is set, or cannot be read. What stays, said in the confirmation and in the answer: the invoices that carry the
number (bookkeeping, kept as long as the books: the document encrypted with the company's key, the text read from it
not), a plain SHA-256 of the number's last
nine digits in the audit chain (`callback.contact_added`; that short a number can be guessed back from its hash), and a
verified payee change's own sentence (`payee.change_verified`, also in the terms an owner signed). Tests:
`test/governance-contact-person.test.ts`.

## Copies at other services

Since 25 December 2026 every erasure of a person and every leaving of a company makes a list of the other places that may
hold a copy, in the same write ([cloud/src/copiesElsewhere.ts](../../cloud/src/copiesElsewhere.ts)). It has the
services this company used, by its own rows, the sealed off-site copy and the outside witnesses. It stands in the answer to
the erasure, in the person's file, and at an address of its own (`/v1/copies-elsewhere/<receipt>`, without a sign-in,
never whose it is). A company gets that address in the answer to leaving, and after a pilot in the closing e-mail. An
erased person can no longer sign in: the owner who erased them sees the address with the words "Send this address to
{name}", and has to send it. Purser's own message to them does not have it.

The page says what Purser does, not what Purser's owner still has to do: those orders stand on the Companies page alone.
When Purser's part is done it says so, and how many lines are left that only the company or the person can do.

| Who asks | Where | What happens |
|---|---|---|
| Purser's code | Twilio | Each WhatsApp message Purser sent for a company that leaves is deleted by its number (`DELETE …/Messages/{sid}.json`), a part at a time; the purge looks once more for messages sent after the company closed. Done only when Twilio answered for every one: how many it deleted, and how many it no longer had. One it will not delete does not hold up the others. After 7 days the owner is asked for what is left, with the numbers |
| Nobody: it goes by itself | Cloudflare (the restore window), Resend (its log) | 30 days, by their own pages. The line is closed the day after. Purser did not look there, and the line says "its period is over", not "erased" |
| Purser's owner | Airwallex and the sealed copy (for a company: once its data is deleted here); Claude's provider | 21 days. The owner asks, then writes down what came of it (erased, nothing found, kept because the law says so) and where the answer is, on the Companies page. The owner is reminded from three days before the day until it is done |
| The company or the person | Slack, Teams, ntfy, the bookkeeping, the company's own file store, a Google, Microsoft or Apple account, push messages | An account that is theirs. The list says what to do there |
| Nobody: nothing to ask | The outside witnesses, a key service | They hold a hash or a key, no data. The line says so |

**The sealed copy.** Each company's engine in the owner's copy is sealed to a key of its own. `npm run copy:forget`
destroys that key, and with it every copy of that engine made since 25 December 2026; it names the older ones, which the owner deletes ([backup-and-restore.md](../ops/backup-and-restore.md#your-own-copy)).
The copies of the database hold all companies in one file: those the owner deletes. A copy made by the nightly job has no
key per company.

**A legal hold** on the company stops the list too: nothing is asked or deleted elsewhere until it is released.

**What it does not do.** It does not make a service answer, and it does not check an answer: the proof is what the owner
wrote down. WhatsApp messages from before their numbers were kept (a notice that an alert was removed, or that a pilot
ends, until 25 December 2026) are not deleted by the code. For a person, a supplier's contact on an invoice included, only
the services of their company's account are listed; the invoice itself stays with the books (below).

Tests: `test/copies-elsewhere.test.ts`, `test/platform-copy.test.ts`.

## What is not erased, and why

- **The books** of a company (suppliers' names and bank details, invoices, payments, approvals that name a person):
  kept while the company uses Purser, then 30 days after it leaves,
  or seven years only if it asks for an archive (Article 2:10 BW, Article 52 AWR); then deleted whole (Art. 17(3)(b)).
- **The audit chain**: never edited; a person's words sealed beside it are crypto-shredded instead
  ([crypto-shredding.md](crypto-shredding.md)).
- **A name where it signed**: the engine's approvals, a payment's reasons (`payment.rationale`) and `signed_by` in the
  monthly reports keep the approver's name: it is part of the record of who approved, kept beside the terms' hash the
  passkey signs, in hash-chained audit rows. Only the person's account becomes a pseudonym.
- **A label or a proposal that holds only the name**: an API key's label that somebody else typed, and a proposed change
  without the person's id or e-mail address, may be about another person of that name, so the erasure leaves them and
  names them to every owner (`key_names_to_check`, `changes_to_check`; [trace.md](trace.md#how-a-person-is-recognised)). An
  owner can revoke the key or refuse the proposal; no route changes a label. After a corrected name, a label with the
  old one is not found: tell the person so.
- **Backups**: D1 Time Travel and the engines' point-in-time recovery keep copies up to 30 days, used only to restore
  after an outage; what was erased is gone from them after that. Once the nightly job is switched on there is also a sealed
  off-site copy. Purser's code never deletes it, and it has no fixed end yet: deleting it is a task of the owner with a day
  ([retention.md](retention.md#rules-per-category)): tell the person so.
- **The security log**: kept a year, the network address cut short, for the security of the service (Art. 17(1)(c)
  and (3)(e)). **Counsel: open**: whether the year holds against an erasure request in every case.
- **Logs already at Cloudflare**: Workers Logs keep a line at most 7 days and hold no visitor's address or location;
  Purser cannot delete one line sooner.

## Register of requests

The owner keeps this register here or in a private copy with the same columns. None has arrived.

| Received | Channel | Right | Controller | Identity check | Answered | What was done |
|---|---|---|---|---|---|---|
| *none yet* | | | | | | |

## See also

- [data-request-identity.md](data-request-identity.md): verifying who asks.
- [retention.md](retention.md): how long each thing is kept.
- [../compliance/gdpr.md](../compliance/gdpr.md#data-subjects-rights): the record and the rights in short.
- [/privacy](../../src/redesign/privacy.ts): what the people concerned read.
