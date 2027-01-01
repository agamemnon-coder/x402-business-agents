# Roles in Purser Cloud: who may do what

Since 5 December 2026 (controls A4f, A8): step-up is on by default, an API key only proposes a key, a person, an invite
or an erasure for an owner's passkey to confirm, and an owner may hold the company's keys to listed networks.

Since 20 November 2026 (review finding 5). Before that day a CFO in Purser Cloud could only read: every approval and
passkey route needed `admin`, so only owners approved, and owners also managed people, keys, webhooks and exports.

Now approving is its own scope, `approve`, and it belongs to the CFO:

- **owner**: `read` + `admin`. Manages the company: people and their invites, API keys, the alert webhook and alert
  targets, connector tokens, exports, the company's name and closing, and files payments for approval.
- **cfo**: `read` + `approve`. Approves and rejects payments with their own approval passkey, enrols that passkey
  (under the rules of [the approval key's life](#the-approval-keys-life)), registers their own security key, and reads
  the signing views (a proposal's exact terms). Manages nothing.
- **accountant**: `read` + `books` (since 22 December 2026). Keeps the company's own accounts, cost centres and VAT codes, and
  changes how a bill is booked ([book-codes.md](../book-codes.md)). `books` opens three routes and no other: no amount, no
  payee, no approval, no payment.
- **viewer**: `read`.
- **external auditor** (a key, not a person; since 11 December 2026): an owner makes it with a fresh passkey assertion
  (`POST /v1/security/auditor-keys`), every owner is told, and it ends by itself within 30 days. `read`, and the /v1
  read API's GETs only, for its own company: it never writes, proposes, pays, exports everything or makes a key
  (`test/cloud-auditor-key.test.ts`). It sees what any read key sees, a payment's evidence and documents included: what
  an auditor checks.
- **a flow in Power Automate** (a key, not a person; since 31 December 2026): an owner makes it with a fresh passkey
  assertion (`POST /v1/security/flow-keys`), every owner is told, and it ends by itself, after 90 days unless the owner says
  otherwise. It has the `read` scope and four routes, `/v1/flow/...`: which payments wait for a signature, which invoices were
  held, what is open, and handing in one file as an upload is. Every other route refuses it, and those four refuse everybody
  else (`test/flow-key.test.ts`). It sees no document, no booking and no account number
  ([power-automate.md](../integrations/power-automate.md)).
- **clerk** (the AP clerk, since 30 November): `read` + `ap` + `books`. Uploads supplier invoices and works the held ones: sees the
  exceptions queue (`GET /v1/engine/exceptions`: each held invoice with its reason codes), adds a note, asks for a
  supplier call-back, and records "bank details confirmed on a number on file". That record says who and when, and that
  the number was one already on file; the number itself is never sent nor stored, and the record approves nothing,
  releases nothing and changes no payee. A clerk never approves, signs, pays (files a payment), changes policy, adds or
  changes a payee, or touches alert targets, keys or people: every such route answers 403.
- **API keys**: `read`, `sync`, `propose`, `admin`, never `approve`, `ap` or `books` (`admin` covers `ap`, so an admin key
  still uploads invoices; the `books` routes take a signed-in person only). No key approves, whatever its scopes: approving is
  a signed-in person's passkey over the exact terms. A key row that says `approve` is read without it.
- **Since 5 December 2026 (controls A4f) an API key only proposes** a key, a person (with their role), a passkey
  invite or an erasure: the call answers `202` with a change that waits a day at most, every owner is told, and nothing
  changes until a signed-in owner confirms it with a passkey assertion over that change's own challenge
  (`POST /v1/changes/{id}/challenge`, then `.../confirm`; never a key): one assertion confirms one change. It then runs
  once, as that owner, with the body the key proposed; a new key's secret or an invite link goes to that owner, never
  to the key, and a key made so stays the proposing key's child (no more scope, no later expiry, revoked with it). Revoking the key voids what it proposed. A key keeps the tighten-only paths: revoking a
  key, filing the CFO's rules (a policy change the CFO signs) and pinning a runner's sync key once. The starter key and
  an owner recovery key keep their one enrolment (there is no owner passkey yet, or none left, to confirm it).

**Looking around with a pilot key (23 Dec).** The start key of a sandbox company opens a session with no passkey
(`POST /v1/auth/starter`, `cloud/src/auth.ts` `STARTER_WRITES`). It reads that company, makes practice invoices, tells
what invoices cost it today, asks Ask Purser, sends feedback and starts the owner's first passkey. Everything else answers 403
`passkey_required`: it never approves, pays, makes a key, takes in an invoice or changes a setting. It ends with the
key, which stops working once the first passkey is made. `test/pilot-look-around.test.ts` walks every route with it.

**Does owner imply approve? No** (separation of duties): in a company that has a CFO, the owner does not approve. A
company "has a CFO" when a CFO who is not erased has a passkey to sign in with; a CFO an owner deactivated still counts
(12 Dec 2026, `cloud/src/auth.ts` `companyHasCfo`: deactivating the CFO never hands an owner the approval; the owners
approve again only once the CFO is erased, and that erasure waits 72 hours, with two owners as with one, and the CFO can
stop it: "Taking the CFO's say away" below, `cloud/src/cfoGone.ts`). A company without one keeps working as
before: there the owner also holds `approve`, and the console says so on the payment card ("You approve as owner: this
company has no CFO"). Adding a CFO who signs in takes `approve` from the owners at their next request.

The signing views are read routes (`GET /v1/engine/proposals/{id}` and, on /try, `GET /v1/engine/proposals/{id}/terms`):
anyone who reads may see what is to be signed; only `approve` signs it. One exception (22 Dec): the exact terms and the
dossier of a payment from the company's own bank hold its full IBAN, so those two answer only who may approve and an owner (`admin`); every other
answer about it carries the last four digits.

**A sign-in from somewhere new (26 Dec).** The first time a person signs in from a browser or a country they did not use in the
last 90 days, they and every owner are told, without a link. Until they confirm with their passkey in that session, it makes no
setting less strict and makes no key, export or person: the sign-in itself does not count as that confirmation. The same holds
for a session that turns up in another browser or country than where it was signed in. No score and no travel speed: only the
browser's name and the country are kept, 90 days (`cloud/src/newPlace.ts`, `test/cloud-new-device.test.ts`).

**Two names on one browser (26 Dec).** Four eyes counts passkeys, and no software proves that two passkeys are two people. When
both signatures of a payment come from the same browser within twelve hours, every owner and CFO is told and the payment says so.
Nothing is blocked: two people may share a computer (`cloud/src/sameBrowser.ts`, `test/cloud-same-browser.test.ts`).

**What Purser's own admin does not do alone (26 Dec).** An act of the platform on one company that loosens or opens something
(a pilot's limits raised, its last day taken away, more time the company did not ask for, a legal hold released, payments going on from records put back from a copy) does not start
when one admin asks for it. A second named admin starts it with their own passkey, or it starts after a day. Every owner and CFO
of the company is told and can stop it, on the same list as what a colleague made less strict, and reads there exactly which number goes from what to
what. It starts only while the admin who asked still has a working key and nothing it changes was changed since: a limit lowered
or a legal hold set anew in the meantime stands. Another key of the same person is
no second admin, and a passkey made in the day before is too new. What tightens starts at once. `cloud/src/platformActs.ts` has
every such route with the reason, held by `test/cloud-platform-acts.test.ts`. An emergency freeze starts at once and leaves a
task: somebody writes down within three days what happened and whether it was right, or an alarm comes back every day.

**Who reads a whole account number (26 Dec).** An owner, the CFO, the accountant and the AP clerk, signed in, and a key that
administers or feeds the books. A viewer and every key that only reads (an auditor's, a connector's, a laptop's) get an account's
last four, whichever route answers: one function decides (`cloud/src/accountView.ts`), and the router runs it over every answer.
An invoice's own paper stays as the supplier sent it. `test/cloud-account-view.test.ts` walks every read route.

## The matrix

`yes`: the role's session may call the route. `no`: refused with 403. The API key column names the scope a key needs,
`never`, or `none (session only)` for a route no key may call whatever its scopes (cloud/src/stepUp.ts
`SESSION_ONLY_ROUTES`). "owner (no CFO)" is an owner of a company without a CFO who can sign in. `test/cloud-roles.test.ts` reads
this table and holds every cell to the code (cloud/src/auth.ts `scopesOf`, the route table's `need`).

| Action | Route | owner | owner (no CFO) | cfo | accountant | viewer | clerk | API key |
|---|---|---|---|---|---|---|---|---|
| Read the books and the payments | `GET /v1/invoices` | yes | yes | yes | yes | yes | yes | read |
| See a payment's exact terms (signing view) | `GET /v1/engine/proposals/{id}` | yes | yes | yes | yes | yes | yes | read |
| The remote attestation view: each Purser OS laptop's last verdict and whether its notary key counts (X-591-053) | `GET /v1/engine/notary/devices` | yes | yes | no | no | no | no | admin |
| See the exact terms as signed (/try signing view); the payee's whole account number on file comes with them only for a signed-in person who may approve, never a key | `GET /v1/engine/proposals/{id}/terms` | yes | yes | yes | yes | yes | yes | read |
| Shadow mode: Purser's decision beside the company's, per invoice | `GET /v1/shadow/decisions` | yes | yes | yes | yes | yes | yes | read |
| The approvals register: who decided, when, the terms hash, the amount and the outcome (approvers' names as the audit log holds them, also of a person since erased: the log is statutory and hash-chained) | `GET /v1/approvals/register` | yes | yes | yes | yes | yes | yes | read |
| Suppliers: invoice counts and totals per currency | `GET /v1/suppliers/summary` | yes | yes | yes | yes | yes | yes | read |
| Post-quantum: what is hybrid, classical or not set up for the company, from its records | `GET /v1/pq` | yes | yes | yes | yes | yes | yes | read |
| Post-quantum: the company's public keys to pin (export manifests, security-event checkpoints, webhooks) | `GET /v1/pq/keys` | yes | yes | yes | yes | yes | yes | read |
| Shadow mode: say what the company did with an invoice in its own process (a signed-in person; a key is refused; 12 Dec) | `POST /v1/shadow/marks` | yes | yes | no | no | no | yes | none (session only) |
| The Finder: say a finding is right or not this one, or take that back (a signed-in person; a key is refused; 24 Dec) | `POST /v1/finder/answers` | yes | yes | no | no | no | yes | none (session only) |
| The month's end: book a line, leave it or take that back; it books, and pays, files and closes nothing (a signed-in person who does the books; a key is refused; 1 Jan 2027) | `POST /v1/month-end/answers` | yes | yes | no | yes | no | yes | none (session only) |
| The month's end: ask the Controller agent to look; it posts nothing (the same people; a key is refused; 1 Jan 2027) | `POST /v1/month-end/look` | yes | yes | no | yes | no | yes | none (session only) |
| A stopped invoice: say that its supplier was asked for a better one, or close that question; Purser writes to nobody, and nothing is released, rejected or paid (a signed-in person; a key is refused; 31 Dec) | `POST /v1/invoices/{id}/question` | yes | yes | no | no | no | yes | none (session only) |
| Who can be asked for their key in a call, and this person's own open question (a signed-in person of any role; a key is refused; 1 Jan 2027) | `GET /v1/its-me` | yes | yes | yes | yes | yes | yes | none (session only) |
| Ask a colleague in a call for their key; it approves and pays nothing, and signs nobody in (a signed-in person of any role; a key is refused; the answer is given on a page of its own, with the asked person's own passkey over this one question; 1 Jan 2027) | `POST /v1/its-me` | yes | yes | yes | yes | yes | yes | none (session only) |
| See how one's own question stands (a signed-in person of any role; a key is refused; 1 Jan 2027) | `GET /v1/its-me/{id}` | yes | yes | yes | yes | yes | yes | none (session only) |
| Take one's own question back, or say that its end was seen (a signed-in person of any role; a key is refused; 1 Jan 2027) | `POST /v1/its-me/{id}` | yes | yes | yes | yes | yes | yes | none (session only) |
| Set the company's payment day, the hour of its message and the short message on other working days; it files, approves and pays nothing (a signed-in owner; a key is refused; 31 Dec) | `POST /v1/payday` | yes | yes | no | no | no | no | none (session only) |
| Shadow mode: import the company's payments file, each row paid in its own process (a signed-in person; a key is refused; 12 Dec) | `POST /v1/shadow/import` | yes | yes | no | no | no | yes | none (session only) |
| Bring the company's supplier list (never a full IBAN; on the list is not on file: a new supplier still waits for a person's check and the CFO's passkey; a signed-in person; 12 Dec) | `POST /v1/suppliers/import` | yes | yes | no | no | no | yes | none (session only) |
| Keep the company's own ledger accounts, cost centres and VAT codes (a signed-in person; a key is refused; 22 Dec) | `POST /v1/books/codes` | yes | yes | no | yes | no | yes | none (session only) |
| Bring those codes as a CSV from the company's package (a signed-in person; a key is refused; 22 Dec) | `POST /v1/books/codes/import` | yes | yes | no | yes | no | yes | none (session only) |
| Make a file for the company's bookkeeping package, and so say what was handed over (a signed-in person; a key is refused; 30 Dec) | `POST /v1/books/files` | yes | yes | no | yes | no | yes | none (session only) |
| Keep what that package calls its journals and suppliers (a signed-in person; a key is refused; 30 Dec) | `POST /v1/books/files/codes` | yes | yes | no | yes | no | yes | none (session only) |
| Change how a bill is booked: account, cost centre, VAT code; never an amount, a payee, an approval or a payment (a signed-in person; a key is refused; 22 Dec) | `POST /v1/engine/invoices/{id}/booking` | yes | yes | no | yes | no | yes | none (session only) |
| Fetch the SEPA bank file a payment was executed as (it holds both full IBANs; v1.7.0) | `GET /v1/engine/proposals/{id}/bank-file` | no | yes | yes | no | no | no | never |
| Read the company's own bank account, last four digits only (22 Dec) | `GET /v1/engine/own-account` | yes | yes | yes | yes | yes | yes | read |
| Set the company's own bank account that a bank file is paid from (the passkey over exactly its name, IBAN and BIC; a published test IBAN only; 22 Dec) | `POST /v1/engine/own-account` | yes | yes | no | no | no | no | none (session only) |
| Record that a flagged bank statement line was checked with the bank (the passkey over the bank's answer and exactly those lines; frees no second payment, but gives back the bill of a file that may never go out again; 22 and 24 Dec) | `POST /v1/engine/proposals/{id}/own-bank-check` | yes | yes | no | no | no | no | none (session only) |
| Record that a payment file was never uploaded and is thrown away (the passkey over exactly that file; pays nothing, the next payment needs a new signature; 24 Dec) | `POST /v1/engine/proposals/{id}/file-thrown-away` | yes | yes | no | no | no | no | none (session only) |
| "I checked it, carry on" on a held invoice (the passkey over its content and exactly the reasons shown; it only ends the hold, the payment is signed as always; 22 Dec) | `POST /v1/engine/invoices/{id}/hold-cleared` | yes | yes | no | no | no | no | none (session only) |
| Pay a bill after all that its supplier says it collects by direct debit (the passkey over the reason and the latest notice shown; it only ends that hold, the payment is signed as always; 22 Dec) | `POST /v1/engine/invoices/{id}/release-debit` | yes | yes | no | no | no | no | none (session only) |
| Set a supplier's own correction aside where no invoice of it is left to reject (the passkey over exactly that correction; the old invoice can then be paid as it was, and is signed as always; 24 Dec) | `POST /v1/engine/invoices/{id}/correction-set-aside` | yes | yes | no | no | no | no | none (session only) |
| Approve a payment with one's own passkey | `POST /v1/engine/proposals/{id}/approve` | no | yes | yes | no | no | no | never |
| Pull or lift the emergency stop (then approved with one's own passkey) | `POST /v1/engine/emergency-stop` | no | yes | yes | no | no | no | never |
| Stop every payment at once, with the session (22 Dec); the route itself then admits only an owner or whoever may approve; starting again is a policy change approved with one's own passkey | `POST /v1/engine/payment-stop` | yes | yes | yes | yes | yes | yes | none (session only) |
| Write down a data breach, or add a line to one (24 Dec); the route itself then admits only an owner or the CFO, with their passkey | `POST /v1/incidents` | yes | yes | yes | yes | yes | yes | none (session only) |
| Write down a data breach, or add a line to one (24 Dec); the route itself then admits only an owner or the CFO, with their passkey | `POST /v1/incidents/{id}/lines` | yes | yes | yes | yes | yes | yes | none (session only) |
| Read the company's record of data breaches (24 Dec); the route itself then admits only an owner or the CFO, and no key | `GET /v1/incidents` | yes | yes | yes | yes | yes | yes | read |
| See what one person made less strict and that waits a day (24 Dec); the route itself then admits only an owner or the CFO, and no key | `GET /v1/waiting` | yes | yes | yes | yes | yes | yes | read |
| Start a waiting change now, as the second person: their own passkey over it (24 Dec); the route itself then admits only an owner or the CFO, never who asked, and no key | `POST /v1/waiting/{id}/confirm` | yes | yes | yes | yes | yes | yes | none (session only) |
| Say that you read what the AI gets wrong, for yourself only (24 Dec); it blocks nothing | `POST /v1/me/ai-told` | yes | yes | yes | yes | yes | yes | none (session only) |
| Tick that Purser and Claude may read the invoices the company uploads (a sandbox company only, an owner with their passkey; 29 Dec) | `POST /v1/company/own-read` | yes | yes | no | no | no | no | none (session only) |
| Take that back, for the whole company (29 Dec) | `POST /v1/company/own-read/withdraw` | yes | yes | no | no | no | no | none (session only) |
| What a person would be able to do in each role, before it is changed (24 Dec); the route itself then admits only a signed-in owner | `GET /v1/users/{id}/role-rights` | yes | yes | no | no | no | no | admin |
| Stop a waiting change (24 Dec); the route itself then admits only an owner or the CFO, and no key | `POST /v1/waiting/{id}/stop` | yes | yes | yes | yes | yes | yes | none (session only) |
| Find the invoices that name a person (24 Dec); the route itself then admits only an owner with their passkey | `POST /v1/engine/person-search` | yes | yes | yes | yes | yes | yes | none (session only) |
| Cancel an approved payment before it is paid (the cancel window), or a batch that waits for its signature | `POST /v1/engine/proposals/{id}/cancel` | no | yes | yes | no | no | no | never |
| Take a payment out of a batch before it is signed | `POST /v1/engine/proposals/{id}/lines/{line}/remove` | no | yes | yes | no | no | no | never |
| File a waiting headless ask into the engine as a proposal (approves nothing: the CFO then signs its exact terms) | `POST /v1/headless/asks/{id}/file` | no | yes | yes | no | no | no | never |
| Reject a waiting headless ask | `POST /v1/headless/asks/{id}/reject` | no | yes | yes | no | no | no | never |
| Draft a delegation's terms (a record of who may prepare; never makes a deputy an approver) | `POST /v1/headless/delegations/draft` | no | yes | yes | no | no | no | never |
| Sign a delegation with one's own passkey | `POST /v1/headless/delegations` | no | yes | yes | no | no | no | never |
| Release a payment held because its confirmation reached no one, with a fresh passkey check (security review, 30 Nov; 22 Dec) | `POST /v1/engine/proposals/{id}/release` | no | yes | yes | no | no | no | never |
| Pay with one's signature (/try) | `POST /v1/engine/proposals/{id}/pay` | no | yes | yes | no | no | no | never |
| Reject a held invoice (/try) | `POST /v1/engine/invoices/{id}/reject` | no | yes | yes | no | no | no | never |
| Start one's own approval passkey | `POST /v1/engine/passkey/start` | no | yes | yes | no | no | no | never |
| Finish one's own approval passkey | `POST /v1/engine/passkey/finish` | no | yes | yes | no | no | no | never |
| Start binding one's post-quantum leg to one's passkey (docs/security/pq-passkey.md) | `POST /v1/engine/passkey/pq/start` | no | yes | yes | no | no | no | never |
| Finish binding one's post-quantum leg (both keys sign the binding) | `POST /v1/engine/passkey/pq/finish` | no | yes | yes | no | no | no | never |
| Remove a post-quantum leg (only with its own signature) | `POST /v1/engine/passkey/pq/{credential}/revoke` | no | yes | yes | no | no | no | never |
| Start one's own security key | `POST /v1/engine/security-key/start` | no | yes | yes | no | no | no | never |
| Finish one's own security key | `POST /v1/engine/security-key/finish` | no | yes | yes | no | no | no | never |
| File an invoice's payment for approval | `POST /v1/engine/invoices/{id}/pay` | yes | yes | no | no | no | no | propose |
| Upload a supplier invoice | `POST /v1/engine/documents` | yes | yes | no | no | no | yes | admin |
| Generate a scenario pack of test invoices (a sandbox company only; 10 Dec) | `POST /v1/sandbox/generate` | yes | yes | no | no | no | yes | admin |
| Type in a test invoice (a sandbox company only; 10 Dec) | `POST /v1/sandbox/invoices` | yes | yes | no | no | no | yes | admin |
| Make a practice copy of one's own invoice, blocked for its real bank account (a sandbox company only, a signed-in person, never a key; 22 Dec) | `POST /v1/sandbox/copies` | yes | yes | no | no | no | yes | admin |
| Say what invoices cost the company today, for the hours saved (a sandbox company only, a signed-in person, never a key; 23 Dec) | `POST /v1/sandbox/time` | yes | yes | no | no | no | yes | admin |
| Switch the practice limit on or off (a sandbox company only; whoever approves its payments, so an owner only with no CFO; a fresh passkey check always, never a key; 23 Dec) | `POST /v1/sandbox/practice-limit` | no | yes | yes | no | no | no | never |
| Pay all approved (one batch proposal) | `POST /v1/engine/batch` | yes | yes | no | no | no | no | admin |
| Run a failed approved payment again | `POST /v1/engine/proposals/{id}/retry` | yes | yes | no | no | no | no | admin |
| Propose the CFO's rule for high-risk payments | `POST /v1/engine/policy/second-key` | yes | yes | no | no | no | no | admin |
| Propose the CFO's cancel window | `POST /v1/engine/policy/cooldown` | yes | yes | no | no | no | no | admin |
| Read the Security settings area (10 Dec) | `GET /v1/engine/policy/security` | yes | yes | yes | yes | yes | yes | read |
| Change the Security settings: tighten at once, propose a loosening for the CFO's passkey (10 Dec; a session with a fresh passkey check, never a key) | `POST /v1/engine/policy/security` | yes | yes | no | no | no | no | admin |
| Add a person | `POST /v1/users` | yes | yes | no | no | no | no | admin |
| Start a person's passkey enrolment | `POST /v1/users/{id}/enrolment` | yes | yes | no | no | no | no | admin |
| See the company's security events | `GET /v1/security/events` | yes | yes | no | no | no | no | admin |
| Make an API key | `POST /v1/keys` | yes | yes | no | no | no | no | admin |
| Set the alert webhook | `POST /v1/webhook` | yes | yes | no | no | no | no | admin |
| Export the company | `POST /v1/export/staged` | yes | yes | no | no | no | no | admin |
| Take one file with all proof of a period (24 Dec); the route itself then admits only a signed-in owner with a fresh passkey | `POST /v1/records/proof` | yes | yes | no | no | no | no | none (session only) |
| Make its next part; the route itself then admits only the owner who started it | `POST /v1/records/proof/{id}/next` | yes | yes | no | no | no | no | admin |
| Close the company (every owner is told, also when an admin key does it) | `POST /v1/close` | yes | yes | no | no | no | no | admin |
| Push the runner's records | `POST /v1/sync` | no | no | no | no | no | no | sync |
| See the exceptions queue (held invoices, reason codes, the work on them) | `GET /v1/engine/exceptions` | yes | yes | yes | yes | yes | yes | read |
| See the differences with the bank that nobody closed yet (26 Dec) | `GET /v1/engine/reconciliation` | yes | yes | yes | yes | yes | yes | read |
| Take one, to find out what happened (it moves no money); the route itself then admits only a signed-in owner, CFO or AP clerk | `POST /v1/engine/reconciliation/{id}/take` | yes | yes | yes | yes | yes | yes | none (session only) |
| Close one that another person took, with a note; the route itself then admits only a signed-in owner, CFO or AP clerk. Where nobody else can sign, the owner who took it closes it alone after 24 hours, with their passkey over exactly that difference | `POST /v1/engine/reconciliation/{id}/sign-off` | yes | yes | yes | yes | yes | yes | none (session only) |
| See the company's money service levels (approval correctness, reconciliation, pay once) | `GET /v1/engine/slo` | yes | yes | yes | yes | yes | yes | read |
| Add a note to a held invoice | `POST /v1/engine/invoices/{id}/notes` | yes | yes | no | no | no | yes | admin |
| Correct what was read from an invoice, or type what could not be read (a signed-in person; it only ever holds the invoice) | `POST /v1/engine/invoices/{id}/correction` | yes | yes | no | no | no | yes | none (session only) |
| Have a document read again that could not be read (a signed-in person) | `POST /v1/engine/invoices/{id}/read-again` | yes | yes | no | no | no | yes | none (session only) |
| See the files the malware scan refused (never the files themselves; 25 Dec) | `GET /v1/engine/stopped-files` | yes | yes | no | no | no | yes | admin |
| Let one of them in that could not be checked in full (a signed-in owner with a fresh passkey assertion; its invoice is always held; never a virus or a file that does things by itself; 25 Dec) | `POST /v1/engine/stopped-files/{id}/let-in` | yes | yes | no | no | no | no | none (session only) |
| Delete one of them now (a signed-in person; 25 Dec) | `POST /v1/engine/stopped-files/{id}/delete` | yes | yes | no | no | no | yes | none (session only) |
| Ask for a supplier call-back on a number on file | `POST /v1/engine/invoices/{id}/callback-request` | yes | yes | no | no | no | yes | admin |
| Record "bank details confirmed on a number on file" (records the call-back only; approves nothing) | `POST /v1/engine/invoices/{id}/callback-confirmed` | yes | yes | no | no | no | yes | admin |
| See the purchase orders and what arrived (25 Dec) | `GET /v1/engine/purchase-orders` | yes | yes | yes | yes | yes | yes | read |
| Record a purchase order (a signed-in person; it pays and approves nothing) | `POST /v1/engine/purchase-orders` | yes | yes | no | no | no | yes | none (session only) |
| Record what arrived against a purchase order (a bill it lets through is paid as any other: signed above the company's limit) | `POST /v1/engine/purchase-orders/receipt` | yes | yes | no | no | no | yes | none (session only) |
| Close a purchase order | `POST /v1/engine/purchase-orders/close` | yes | yes | no | no | no | yes | none (session only) |
| Say which order an invoice is for that names none (it may then ask what came in on it, and no more) | `POST /v1/engine/purchase-orders/link` | yes | yes | no | no | no | yes | none (session only) |
| Take that back, while nothing of the invoice is filed for payment | `POST /v1/engine/purchase-orders/unlink` | yes | yes | no | no | no | yes | none (session only) |
| Bring purchase orders as a CSV | `POST /v1/engine/purchase-orders/import` | yes | yes | no | no | no | yes | none (session only) |
| Say that a held invoice is not paid (final, with a reason, every owner told; no passkey, since it can only stop money; never one that sets another invoice free; 22 Dec) | `POST /v1/engine/invoices/{id}/do-not-pay` | yes | yes | no | no | no | yes | none (session only) |
| Say that a bill was already paid another way (Purser never pays a closed bill; 24 Dec) | `POST /v1/engine/invoices/{id}/paid-elsewhere` | yes | yes | no | no | no | yes | none (session only) |
| Open such a bill again (the CFO then signs its payment whatever its amount; 24 Dec) | `POST /v1/engine/invoices/{id}/paid-elsewhere/reopen` | yes | yes | no | no | no | yes | none (session only) |
| Accept a credit note that was checked with its supplier (it is booked; nothing is paid and no payment changes; 30 Dec) | `POST /v1/engine/invoices/{id}/accept-credit` | yes | yes | no | no | no | yes | none (session only) |
| See which mails brought no invoice (24 Dec) | `GET /v1/mail/no-invoice` | yes | yes | no | no | no | yes | none (session only) |
| See whether the company's mailbox is connected (1 Jan) | `GET /v1/mail/mailbox` | yes | yes | no | no | no | no | admin |
| Save the mail the card shows, as it came in (1 Jan) | `GET /v1/mail/mailbox/{id}` | yes | yes | no | no | no | no | none (session only) |
| Read one of those mails: sender, subject, files and links (24 Dec) | `GET /v1/mail/{id}/summary` | yes | yes | no | no | no | yes | none (session only) |
| Say what such a mail was (24 Dec) | `POST /v1/mail/{id}/settle` | yes | yes | no | no | no | yes | none (session only) |
| Add a new supplier from an invoice (a payee, then the CFO's passkey) | `POST /v1/engine/invoices/{id}/supplier` | yes | yes | no | no | no | no | admin |
| Add a supplier contact to the master data, from the company's own records (the call-back is made on it; a signed-in owner, fresh passkey assertion) | `POST /v1/engine/supplier-contacts` | yes | yes | no | no | no | no | none (session only) |
| Put a phone number on file that the owner found themselves, for a new or changed account with no number from before the change that can be reached; for a changed account whose new bill prints it too, someone else then records the yes, where there is someone else (a signed-in owner, fresh passkey assertion) | `POST /v1/engine/callbacks/accounts/{id}/phone` | yes | yes | no | no | no | no | none (session only) |
| Add an alert target | `POST /v1/alerts/targets` | yes | yes | no | no | no | no | none (session only) |
| See the changes API keys proposed | `GET /v1/changes` | yes | yes | no | no | no | no | admin |
| Confirm a change an API key proposed (a signed-in owner, a passkey assertion over that change's own challenge) | `POST /v1/changes/{id}/confirm` | yes | yes | no | no | no | no | admin |
| Set the networks the company's API keys may call from (a signed-in owner, fresh passkey assertion) | `POST /v1/security/ip-allowlist` | yes | yes | no | no | no | no | none (session only) |
| Ask to re-enrol a laptop reported lost (a signed-in owner, fresh passkey assertion; a second person confirms) | `POST /v1/engine/notary/devices/reenrolments` | yes | yes | no | no | no | no | admin |
| See the lost laptops that wait to be let back in (the route itself admits only an owner or the CFO in their own session) | `GET /v1/engine/notary/devices/reenrolments` | yes | yes | yes | yes | yes | yes | read |
| Send the lost laptop's own answer, from its TPM (a signed-in owner, fresh passkey assertion) | `POST /v1/engine/notary/devices/reenrolments/{id}/proof` | yes | yes | no | no | no | no | admin |
| Confirm a lost laptop's re-enrolment as the second person, or as the one who asked 72 hours after every owner was told (the route itself then admits only an owner or the CFO, signed in with their own passkey, fresh assertion; never a key) | `POST /v1/engine/notary/devices/reenrolments/{id}/confirm` | yes | yes | yes | yes | yes | yes | read |
| Cancel a lost laptop's re-enrolment that waits (a signed-in owner, fresh passkey assertion) | `POST /v1/engine/notary/devices/reenrolments/{id}/cancel` | yes | yes | no | no | no | no | admin |
| Take back a release or a boot application laptops may run (a signed-in owner, fresh passkey assertion) | `POST /v1/engine/notary/measurements/withdrawn` | yes | yes | no | no | no | no | admin |
| Read what the engine judged last for a laptop, for a check by someone else | `GET /v1/engine/notary/devices/{device}/evidence` | yes | yes | no | no | no | no | admin |

Some routes add their own rule on top of the scope: the passkey, security-key and approve routes, and the clerk's work
on a held invoice (notes, call-backs: the record names a person), take a signed-in person only (a key is refused
whatever its scopes); alert targets, the security setting, the IP allowlist for keys and confirming a key's proposal
take a signed-in owner with a fresh passkey assertion, and so does a supplier contact for the call-back (X-PLAN-062). The
call-back's own routes (`GET /v1/engine/callbacks`, `POST /v1/engine/callbacks/open`, `GET
/v1/engine/callbacks/{id}/statement`, `POST /v1/engine/callbacks/{id}/outcome`) let a reader in, then admit only a
signed-in owner, CFO or AP clerk (never a viewer, an accountant or a key), and the outcome is recorded only with that
person's own approval passkey, past its cooling-off ([fraud-defense.md](fraud-defense.md)). A note of a call about a held bill
(`GET /v1/engine/bill-calls`, `GET /v1/engine/bill-calls/{id}/statement`, `GET
/v1/engine/bill-calls/{id}`, `POST /v1/engine/bill-calls/{id}/note`; withdrawing one: an owner, another than who noted it) asks
exactly the same of the person, and pays nothing; "Ask again before sensitive changes" is on by default (since 5
December 2026, for new and existing companies), so sensitive routes need a fresh passkey check unless an owner switched
it off, and a policy, limit, payee, role or key change needs one always (cloud/src/stepUp.ts `CONTROL_ROUTES`). The
"API key" column names the scope a route needs; on `POST /v1/keys`, `POST /v1/users`, `POST /v1/users/{id}/enrolment`
and `POST /v1/users/{id}/erase` a key's call is only a proposal (above). When an owner sets an IP allowlist for the
company's keys, a key's call from any other address is refused before any route runs (`403 ip_not_allowed`).

Asking to go on or to talk at the end of a pilot, and answering its three questions (`POST /v1/pilot/next`, `POST /v1/pilot/answers`;
24 December 2026), take a signed-in owner or CFO of a pilot company: another role is refused by the route itself, and so is every key.

## The approval key's life

Review finding 2 (20 November 2026): before that day a new approval passkey needed nothing but the signed-in owner,
and one platform admin could issue a recovery for any owner, so the operator could reach an owner's session, then a new
approval key, then approvals. Now (src/engine/host.ts `passkeyFinish`, cloud/src/engine/routes.ts):

- **The company's first approval key** is enrolled as before: the signed-in person is the confirmation.
- **Any key added while one is active** (another person's, or a replacement of one's own) counts only with one of:
  - an **endorsement**: an active approval key's signature over the new key's id and the SHA-256 of its public key
    (`purser.approval-key.endorse/v1`), verified by the engine; a key still in its cooling-off cannot vouch;
  - a **second owner's co-signature**: an owner other than the person enrolling, who is not deactivated, signs the same
    challenge with their own sign-in passkey, verified by the cloud. Not every owner may: see "Who confirms a new
    approval key" below;
  - an **account recovery** of that person by two platform admins (below), good for one approval key.
  Without one the new key stays pending for its ten-minute window and the answer (409 `endorsement_required`) names
  the challenge to sign; a bad endorsement or co-signature is refused (403 `endorsement_refused`).
- **Who confirms a new approval key** (24 December 2026, `cloud/src/keyVouch.ts`). An owner alone can add a CFO, invite
  them and sign in as them, so that owner must not also be the second person who confirms the key:
  1. While a CFO, not deactivated, holds an approval key past its cooling-off, only a CFO's own approval key confirms a
     new one. No owner does: not with a co-signature, not with an approval key from before the company had a CFO, not
     through a second owner they invited. This also covers a new key on that CFO's own account, when they are the only
     CFO: an owner can put a sign-in passkey of their own on it, but gets no approval key there. The rule goes on while
     a CFO's new key waits its 72 hours, if a CFO's own key confirmed it. So when the only CFO changes phones, no owner
     can put another key in the waiting one's place, or confirm one for a person of their own. Nobody confirms a key in
     those 72 hours; after them the CFO's new key does. It is still best to add a second key, a security key in the
     company safe, before changing phones: then the CFO also approves payments in those 72 hours. A CFO's key of a kind
     the FIDO Alliance reports unsafe keeps this rule in force as well: it confirms nothing, and no owner steps in for it
     before that CFO was deactivated and reactivated, as after a lost phone.
  2. Otherwise an owner may, for example for a company's first CFO. But not the owner who added the person or whose
     invite they last accepted, while another active owner could. And never that owner while the person holds an
     approval key past its cooling-off (this matters in a company without a CFO, where the owners approve).
  3. Nobody is locked out. In a firm with one owner and one CFO, rule 2 lets that owner confirm the CFO's first key. If
     the CFO is gone, an owner deactivates or erases them. If only the phone is lost and the CFO has no second key, an
     owner deactivates and then reactivates them. Their keys stop, and the next key falls under rule 2.
  Every key confirmed this way waits its 72 hours, and everyone who holds an approval key is told by e-mail and named in
  the event (`approvers_told`). `test/cloud-key-vouch.test.ts`.
  `test/authority-search.test.ts` looks for a way round these rules on the real routes. Every pair of two owners, the
  accountant, the clerk, a viewer and an API key, the CFO's named stand-ins among them, takes the steps that touch who
  may approve (thirteen kinds, `test/support/authoritySearch.ts`), in every order up to a depth and longer ones at
  random, and tries to pay a bill the CFO never signed. It is a search, not a proof. The only way it finds is the one
  under "Taking the CFO's say away": the CFO's access taken away, 72 hours, and a CFO who did not say no in them.
  Since 26 December the bill is also filed as a batch, and two of Purser's platform admins may give an owner back a lost
  account; neither opens a way. A batch whose line somebody changed in the ledger after it was filed pays nothing on the
  CFO's signature. A hole made on purpose, a new key without its waiting time, is found both ways.
- **Stopping a key you did not make** (24 December 2026): while a key on your own account is in its cooling-off, you can
  stop it yourself once another approval key of yours is past its own. Before, only another owner or approver could, and
  in a firm with one owner that was the owner who had made it.
- **What stays open** in who confirms a key:
  - The owners can end the CFO's say, one of them or all together, but never at once and never unheard: "Taking the CFO's
    say away" below. **A CFO without an address on record gets no e-mail**, and neither does anyone while the
    company's Purser Cloud has no e-mail provider ([cloud.md](../cloud.md#purser-clouds-own-e-mail)); then only the owners and the company's log have it, and the answer to
    the owner says so (`cfo_told`). When an owner changes the address first, the old address is told of that.
  - While no CFO holds a key that is past its cooling-off, or one that a CFO's own key confirmed, an only owner can still
    confirm a key on the CFO's account, or one for a person of their own. That is so in the first 72 hours of a first
    CFO's key, and again each time every key of the CFO was stopped: after a deactivation, or a role change (for the
    company's only CFO who signs refused, 409 `last_cfo`, until another CFO's approval key is past its cooling-off), or when an owner stops the
    CFO's new key while it waits. Without `{ add: true }` such a key takes the place of the CFO's waiting
    key. Since 26 December 2026 the CFO stops it themselves on the page `/cfo-stop`, with a sign-in passkey they had
    before it. A second owner whom the first one made up can confirm too. Every owner, and the CFO and
    everyone who holds an approval key (at the address on record), is told, and the 72 hours run.
  - The company's very first approval key asks for nobody, as before. Since 26 December 2026 it does cool off when the
    company has a CFO who is somebody else and has a sign-in passkey: an owner could otherwise add a CFO of their own
    before the real one made a key, and pay with it at once.
- **A CFO signs for an agent** (an agent's passport, or a spend over it) only with an approval key past its cooling-off
  on record, and with a sign-in passkey that is older than that key or than the cooling-off itself (403
  `no_approval_key`, `cooling_off`). So a CFO account an owner has just made signs nothing for an agent. A new passkey on
  the CFO's own account signs nothing for an agent for 72 hours. The CFO is told by e-mail when it is added, if an
  address is on record, and an owner can remove it. If nobody removes it, it signs after that.
- **Cooling-off**: such a key approves nothing for 72 hours (`APPROVAL_KEY_COOLING_HOURS`, never below 24 in the
  deployed Worker). An approval it signs in that time is refused (403 `cooling_off`, with the time it ends); nothing is
  paid. A test company of /try waits 0, and the answer says so.
- **Who is told**: every active owner. A deactivated person gets one notice, that their own access stopped, and no
  company mail after it (24 December 2026, `cloud/src/ownerNotice.ts`). An erased person gets one notice too, at the
  address they had, read before it is erased (`cloud/src/app.ts` `tellErased`). Without an address there is no notice.
- **Told and logged**: every new key, every refusal and every recovery step is a security event every owner reads in
  the console and an event to the company's alert webhook; refusals are also in the cloud's security log
  (`access.denied` with the reason) and the engine's audit log (`passkey.endorsement_required`,
  `passkey.endorsement_refused`, `passkey.key_authorised`, `passkey.cooling_off_refused`).

## Taking the CFO's say away

Since 26 December 2026 (`cloud/src/cfoGone.ts`, `cfoStop.ts`, `eraseNow.ts`). Until that day one owner who erased the CFO
waited 72 hours, but a second owner could confirm it with their passkey, and then the owners approved any amount at once.
That route is gone. The owners of a company may still part with their CFO; it takes 72 hours, the CFO is told first, and
the CFO can say no.

- **Erasing the CFO waits.** `POST /v1/users/{id}/erase` answers `202 { waits_until, cfo_told }`. For 72 hours nothing
  changes: the CFO signs in and approves, the owners do not. Then the five-minute job carries it out, and the owners
  approve from that moment. Asking twice, or a second owner asking too, makes it no sooner.
- **The CFO is told at once** at every e-mail address on record: their own, and those of the accounts they sign in with.
  Every owner is told too. The mail has no link; it says which page to open. An owner who first changes or removes the
  CFO's address, or a linked account, waits 72 hours before this can be asked at all (409 `cfo_address_changed`). When
  the CFO has an address and no mail went, nothing waits (503 `cfo_not_told`).
- **The CFO stops it with their own passkey**: signed in, under what waits (`POST /v1/waiting/{id}/stop`), or on the page
  `/cfo-stop`, which needs no sign-in, because an owner may have deactivated them first. The passkey signs under a tag of
  its own (`purser/cfo-stop/v1`); it opens no session and approves nothing. A passkey an owner removed still counts there
  (its public half is kept for this alone, `cfo_old_passkeys`). A kept passkey is never replaced: no other key can be
  enrolled under its id (401), the public key decides whose signature it is, and the same passkey enrolled again counts
  from the first time.
  The page works while the platform is frozen. An owner can take the removal back as well. An owner may
  ask again after a stop; the 72 hours then start again, and so does the CFO's say. When the CFO stops it while the job
  is already ending their approval keys, they stay CFO, may make a new approval key at once, and are told so.
- **It does not wait** where another CFO signs already: active, able to sign in, with an approval key past its
  cooling-off that signs. A key of a kind the FIDO Alliance reports unsafe signs nothing, so a CFO who holds no other does
  not count ([approver-continuity.md](approver-continuity.md), case 19). Nor does it wait for a CFO who never made a
  passkey, nor in a visitor's test company.

The other roads to the same end, and what stops them:

- **Give the CFO another role.** 409 `last_cfo` until another CFO signs, by the same measure. A CFO an owner has just
  added is not enough, nor one whose only key is of a kind reported unsafe. Of two CFOs who sign, sent away at the same
  moment, one stays.
- **Deactivate the CFO.** At once, since access must be able to stop at once. No owner approves by it: a deactivated
  CFO still counts.
- **Add a CFO of one's own, before or after that.** Their approval key waits 72 hours, also when it is the company's
  first; and it is not made at all for 72 hours after an owner changed the CFO's e-mail address. The CFO is told of the
  key, also when deactivated, and stops it on `/cfo-stop`. When a CFO with a passkey has an address and no mail went, the
  new key is stopped at once (503 `cfo_not_told`) and the owners are told; it can be added again. After a deactivation they can
  do so for 30 days, so a company is not held for ever by someone who left. A key the CFO's own approval key confirmed
  stays, unless the key that confirmed it is of a kind reported unsafe since.
- **Take the CFO's passkey away, or put one of one's own on the CFO's account.** Never the last one (409 `last_cfo`).
  The old passkey still stops both of the above. A new one gets no approval key where the CFO holds one that works
  (above); where the CFO has none yet, the key made with it waits 72 hours like any other, and the CFO stops it.
- **Two CFOs, both erased.** Each waits, unless one of them signs.
- **A backup put back, or the database put back in time (`cloud/src/accessKept.ts`).** A removal that waited then is
  closed: an owner asks again. A company with a CFO now (a deactivated one too) and none in the older copy approves 72
  hours later. A CFO's passkey that an owner removed since keeps its no, also when that CFO is deactivated now. Only the
  platform's operator does this.

What it does not do: decide who is right. An owner who keeps asking and a CFO who keeps saying no are held where they
are, and payments above the limit wait for the CFO, or for a new CFO's key once the 30 days are over.
`test/cloud-cfo-gone.test.ts`, `test/cloud-cfo-stop-attacks.test.ts`, `test/cloud-two-rules-at-once.test.ts`,
`test/authority-search.test.ts`.

**Owner recovery takes two platform admins.** `POST /v1/admin/tenants/{id}/recovery` by one named admin key asks for
it (how the owner was checked: `video_call`, `in_person` or `phone_callback`); no key is issued. A second, different
named admin key approves it with `POST /v1/admin/tenants/{id}/recovery/{request}/approve`, and only then is the
one-day recovery key issued. The legacy single admin token takes no part. There is one platform admin today, so no recovery can be made until a
second person holds a named admin key: an only owner who loses their only passkey stays locked out. Both admin key ids are in the security event.
