# Answering a request about a person's data (GDPR Arts. 12 to 22)

> **An engineering inventory, not legal advice.** Test money only. How Purser answers a person who asks what it holds
> about them, or asks for a correction, an erasure, a copy to take elsewhere, a restriction or to object, and what the
> product does for each right. Written 21 December 2026; review by 21 June 2027, or when a route or a period changes.
> Points that need a lawyer are marked **Counsel: open**.

## Who answers

| The data is | Controller | Who answers the person |
|---|---|---|
| A pilot request, a privacy or security message, the website's logs, the demo, Ask Purser, the platform's security log (R6, R8, R10 to R18 of [gdpr.md](../compliance/gdpr.md)) | Purser (the eenmanszaak, KvK 99470160; its owner in person) | Purser, at `privacy@purseragent.com` |
| A company's own records in Purser Cloud: its people, its suppliers, its books (R1 to R5, R7, R9) | The company that uses Purser | The company. Purser is its processor: it passes the request on and helps (the [DPA template](../compliance/templates/dpa.md), Art. 28(3)(e)) |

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
5. **Close it** in the register: what was done and the date. Kept until answered and a year after (R13, proposed; the
   owner to confirm), to show it was answered.

## What the product does for each right

| Right | Pilot requests (Purser controls) | Purser Cloud (the company controls) |
|---|---|---|
| **Access** (Art. 15) | `POST /api/pilot-requests/subject` with `{ "action": "export", "email": "…" }` (or `"reference"`), behind the inbox key: every request for that address, its optional fields, status, sign-in provider, sample invoice's name and hash (the file itself from `/api/pilot-requests/invoice?ref=`), and when it will be deleted ([worker/src/pilotDesk.ts](../../worker/src/pilotDesk.ts)) | The person: `GET /v1/me/data`, their account, access, linked sign-in accounts, passkeys (ids and dates), sessions and their own security events, as a JSON download. The company's books: an owner's export (`GET /v1/export`, `POST /v1/export/staged`) ([cloud/src/privacy.ts](../../cloud/src/privacy.ts)) |
| **Rectification** (Art. 16) | The person sends a new request; the owner erases the old one on request | The person corrects their name (`POST /v1/me/name`) and language (`POST /v1/me/language`); an owner corrects a name or e-mail address (`POST /v1/users/{id}/profile`: a signed-in owner, passkey checked in the last five minutes, never a key, and every owner is told, because security notices go to that address). A supplier's bank details only through the payee-change procedure, so a "correction" cannot be a fraud ([src/policy/payeeChange.ts](../../src/policy/payeeChange.ts)) |
| **Erasure** (Art. 17) | The same route with `"action": "erase"`: the request and every row beside it (status, optional fields, sign-in provider, sample invoice, duplicate key), at once. By address also the person's lead and their part of the company's record; the answer says what stays there and may name them (`records_stay`, `second_person_look`), for the owner to read ([data-inventory.md](data-inventory.md#the-company-desk-the-sites-worker)). That takes the inbox key itself, never the relay token. By reference only the request goes. Otherwise deleted after 12 months, a sample invoice and its file name after 90 days. Cloudflare can restore the store to a moment in the past 30 days: [what that means](retention.md#what-is-not-minimised-and-why) | `POST /v1/users/{id}/erase`: the name becomes a pseudonym; e-mail, passkeys, sessions, linked accounts, keys and the person's own e-mail alert targets go at once. The books stay: bookkeeping law keeps them seven years (Art. 17(3)(b); [retention.md](retention.md)). A company leaves by `POST /v1/offboarding` |
| **Restriction** (Art. 18) | The owner marks the request `done` and does not use it while the question is checked; erasure on request | An owner deactivates the person (`POST /v1/users/{id}/deactivate`): no sign-in, nothing deleted; a legal hold keeps records unchanged (`legal_holds`) |
| **Portability** (Art. 20) | The export above is JSON | `GET /v1/me/data` (JSON); the company's export (JSON and CSV) |
| **Objection** (Art. 21) | Not on Art. 6(1)(f): a pilot request rests on (b). The person can withdraw it: erasure | For Purser's own activities on (f) (R6, R8, R11, R12, R14, R16), Purser stops unless its grounds override or it needs the data for a legal claim; for a message from Purser (R18) always, at once: *They said stop* on the Growth desk or the company's record ([data-inventory.md](data-inventory.md#the-growth-desk-the-sites-worker)); for the company's data, the company decides |
| **No automated decision** (Art. 22) | No model reads a pilot request | No decision about a person is made by a model ([ai-policy.md](../compliance/ai-policy.md)) |

Every one of these reads and writes one company's or one pilot request's rows only; the tests hold the refusal as well
as the success: another company's people are never read or changed, another person's request is never returned
(`test/cloud-subject-rights.test.ts`, `test/pilot-subject-rights.test.ts`), and erasure under a legal hold is refused
(`test/cloud-legal-hold.test.ts`).

## What is not erased, and why

- **The books** of a company (suppliers' names and bank details, invoices, payments, approvals that name a person):
  kept seven years under Article 2:10 BW and Article 52 AWR, then deleted whole (Art. 17(3)(b)).
- **The audit chain**: never edited; a person's words sealed beside it are crypto-shredded instead
  ([crypto-shredding.md](crypto-shredding.md)).
- **The security log**: kept a year, the network address cut short, for the security of the service (Art. 17(1)(c)
  and (3)(e)). **Counsel: open**: whether the year holds against an erasure request in every case.
- **Logs already at Cloudflare**: Workers Logs keep a line at most 7 days and hold no visitor's address or location;
  Purser cannot delete one line sooner.

## Register of requests

The owner keeps this register here or in a private copy with the same columns. Test data only: none has arrived.

| Received | Channel | Right | Controller | Identity check | Answered | What was done |
|---|---|---|---|---|---|---|
| *none yet* | | | | | | |

## See also

- [data-request-identity.md](data-request-identity.md): verifying who asks.
- [retention.md](retention.md): how long each thing is kept.
- [../compliance/gdpr.md](../compliance/gdpr.md#data-subjects-rights): the record and the rights in short.
- [/privacy](../../src/redesign/privacy.ts): what the people concerned read.
