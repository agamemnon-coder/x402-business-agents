# Fraud defences against AI-driven CFO and supplier fraud

A language model makes the old frauds cheap: a "change of bank details" letter in the supplier's own voice, a CEO's or
CFO's urgent request in the right tone, a run of invoices each just under the limit. The CFO's passkey over the exact
terms (the money path, [CLAUDE.md](../../CLAUDE.md)) stops anyone from changing a payment after it was signed. It does
not stop the CFO, or code within the CFO's limit, from paying a fraudster's account that looks right. The controls
below aim at that gap.

Every one of them **only adds a hold or a refusal, never an approval**. None of them can make a payment run that did not
run before: a "match", a confirmed call-back or a low score lets the rules that were there before decide, as they did.
Turning one off is a loosening ([src/policy/loosens.ts](../../src/policy/loosens.ts) through
[src/policy/fraudDefenseRule.ts](../../src/policy/fraudDefenseRule.ts)): proposed on the runner, approved with Face ID.
The call-back is **on by default for a real company** and off for the public demo (owner's decision of 10 December
2026); the others are **off by default** (each section says why). All are test money only, like the rest of Purser.

| Control | Policy key (default) | Where it acts | Code | Tests |
|---|---|---|---|---|
| 1. Call-back by phone on a known number | `payee.callback_verify` (on for a real company, off for the demo) | execution guard: refuses every payment to the account | [callbackVerify.ts](../../src/policy/callbackVerify.ts), [printedContacts.ts](../../src/policy/printedContacts.ts), [companyDefaults.ts](../../src/policy/companyDefaults.ts) | [callback-verify.test.ts](../../test/callback-verify.test.ts), 13; [callback-phone-only.test.ts](../../test/callback-phone-only.test.ts), 15; [callback-default.test.ts](../../test/callback-default.test.ts), 9; [cloud-callback-default.test.ts](../../test/cloud-callback-default.test.ts), 3; [cloud-callback-routes.test.ts](../../test/cloud-callback-routes.test.ts), 21 |
| 2. Verification of Payee | `payee.vop` (off), `payee.vop_not_possible` (hold) | code's approval alone: held for the CFO | [vop.ts](../../src/policy/vop.ts), fake [test/fakes/vop.ts](../../test/fakes/vop.ts) | [vop.test.ts](../../test/vop.test.ts), 10 |
| 3. The company's own anomaly model | `fraud.anomaly_model` (off) | code's approval alone: held for the CFO | [src/fraudmodel/](../../src/fraudmodel/) | [anomaly-model.test.ts](../../test/anomaly-model.test.ts), 11 |
| 4. Owner account hardening | none | the accounts around Purser | [owner-accounts.md](owner-accounts.md), [ownerAccounts.ts](../../src/ops/ownerAccounts.ts) | [owner-account-check.test.ts](../../test/owner-account-check.test.ts), 5 |
| 2b. VoP in the flow and at the guard (round 7) | `payee.vop` (off) | the payables flow asks; the execution guard refuses a no match, signed or not | [vop.ts](../../src/policy/vop.ts) `vopBeforePaying`, `vopRefusal`, `vopProviderFromNames`; [pay.ts](../../src/ap/pay.ts) | [vop-wired.test.ts](../../test/vop-wired.test.ts), 16 |
| 6. The same invoice under another supplier (round 7) | none (always) | the Checker's code findings: held for a person; a filed payment held at the execution guard | [checkerCore.ts](../../src/ap/checkerCore.ts) `codeFindings` | [ap-cloned-invoice.test.ts](../../test/ap-cloned-invoice.test.ts), 26; [payables-clone-routes.test.ts](../../test/payables-clone-routes.test.ts), 4 |
| 7. The verification step and a supplier's denial (round 7) | none (always) | a payee change's or a new supplier's verification, proposal and execution | [changeVerification.ts](../../src/policy/changeVerification.ts) | [payee-change-verification.test.ts](../../test/payee-change-verification.test.ts), 20; [payee-add-verification.test.ts](../../test/payee-add-verification.test.ts), 5 |
| 5b. Five more signs that hold a bill (24 Dec 2026) | none (always) | the code findings, on arrival and on every second look: held for a person | [fraudChecks.ts](../../src/ap/fraudChecks.ts), [fraudFacts.ts](../../src/ap/fraudFacts.ts) | [fraud-checks.test.ts](../../test/fraud-checks.test.ts), 128; [credited-bill-waits.test.ts](../../test/credited-bill-waits.test.ts), 42 |

What was already there and stays as it is: the payee change in three steps (a request, a person's verification, the
CFO's approval: [payeeChange.ts](../../src/policy/payeeChange.ts)), Airwallex's account and name check before a payee is
proposed ([payeeName.ts](../../src/airwallex/payeeName.ts)), the payee cooling-off and the one-cent micro-verification
([payeeCooling.ts](../../src/policy/payeeCooling.ts)), the second channel for large payments
([secondChannel.ts](../../src/policy/secondChannel.ts)), the anomaly hold on a payee's median
([anomaly.ts](../../src/policy/anomaly.ts)), structuring detection and shared fraud intelligence
([fraud-intel.md](fraud-intel.md)).

## 1. The call-back

**The attack.** An invoice says the supplier's bank changed and gives a number "for questions". The person who checks
calls that number and reaches the fraudster, who confirms. The existing step 2 of a payee change asks a person to say,
in free text, that they verified on a known contact; nothing checked that the contact was known, and a sentence is easy
to type.

**The control.**

- **Master data, kept by a person.** `supplier_contacts` holds each supplier's phone numbers and addresses, each with
  its source from a fixed list (`master_data`, `contract`, `onboarding_call`, `prior_correspondence`; "invoice" and
  "email" are not on it) and the time it was added. Only a person adds one (`addSupplierContact`, actor `human`): an
  agent reads the supplier's text, which may be the fraudster's.
- **A task for a person**, opened for the new or changed account (`openCallbackTask`, anyone may open it: it changes
  nothing). Its contact is one from the master data **as it stood before the change was requested**. A contact is
  refused, with the reason recorded, when it was added at or after the request, when its source names the document the
  change came with, or when its number or address appears in that document's text as Purser holds it (the invoice's
  reading and findings, its extraction).
- **Only a phone call confirms** (22 December 2026). Whoever took over a supplier's mailbox answers its mail, so an
  e-mail address may bring a "no" or no answer, never `CONFIRMED_ON_KNOWN_CONTACT`: no statement is handed out for it, it
  is refused and audited when recorded, and refused again at the execution guard just before the payment. A "yes" by
  e-mail that a company's record holds from before this rule therefore no longer counts for a payment that is not out
  yet; the page says so and asks for a call. A phone number is chosen before an e-mail address.
- **A note of a call is not a call-back** (24 December 2026). In a pilot a company calls about its own held bills, which
  Purser never pays. What was said is kept as a note (`src/policy/billCall.ts`): the supplier's, not the supplier's, or
  nobody answered, signed with a passkey under a tag of its own ("purser/bill-call/v1") over the bill, its account and the
  number called. It ends no hold, adds no payee and no payment check reads it, so when the company pays that account for
  real, the call-back above is still asked. A "no" is named first on every later bill with that account, whoever sends
  it. A number put on file after the first bill of that supplier with that account came counts only with
  the place it was found, and never when such a bill prints it; one typed on the card that may not be used is not stored.
  A "no" noted by mistake can be withdrawn by another owner than the one who noted it, with a passkey over a statement
  of its own: both stay on file and on the page, and no hold ends with it.
- **A number from the bill is not a known number** (22 December 2026). What a bill's page and the mail it came with
  print is kept with the document as digits and addresses only (`printedMeta`). A contact put on file after that document
  came and printed on it, or on another bill with the same new account, is refused. One on file before it came is the
  supplier's own, also when the genuine bill prints it. A supplier's own number is often on its bill, so a printed number
  can still count when the record says where else it was found: for a **new** supplier, also one put on file as a contact
  before the account was asked for (the page then shows, when the call is made, that it is on the bill); for a supplier
  **already on file**, only through the next rule.
- **A supplier with no number on file is held, with a way on** (22 December 2026). The page says how to find one: an old
  contract, an earlier paid invoice, the company register, or a website whose address the person types in; never this
  invoice or its e-mail. A signed-in owner puts that number on file with where it was found (`addFoundPhone`), which
  confirms nothing: it is then the one contact from after the request that the call may be made on; the latest one found
  counts, so a wrong number is put right. Refused while a number from before the change is there to call, unless a signed
  call-back for this account says that number cannot be reached (`CONTACT_UNREACHABLE`); refused after a denial; and
  refused where the place named is the invoice or its e-mail, in English, Dutch, German or French. A number the bill
  itself prints is refused at first and the page says so; the owner then says again that they found it elsewhere, and
  that it is on the bill is shown on the call to make and kept in the audit row and the owners' notice. One thing
  more is asked of every number, also one from before the change (24 Dec 2026): the "yes" is recorded by someone else than
  the owner who put it on file, where the company has someone else with an approval passkey (`finderRefusal`; by account
  and by name; whose word it was comes from the audit row of its adding, so it holds for older numbers too). It is refused when recorded and again at the execution guard. Audited
  (`callback.restarted`) and told to every owner. In a firm of one person the owner does both, so the call-back itself
  does not stop them. Four eyes does: while it is on, as a company in Purser Cloud starts, adding a supplier or changing
  its account takes the signatures of two different people, so one person alone can do neither
  ([cfo-policy.md](../cfo-policy.md#four-eyes-two-people-above-a-threshold)).
- **The outcome, signed with the person's passkey.** One of five fixed codes, and no free text:
  `CONFIRMED_ON_KNOWN_CONTACT`, `NO_ANSWER` (an attempt; the task stays open), `DENIED_BY_SUPPLIER`, `DETAILS_DIFFER`,
  `CONTACT_UNREACHABLE`. The statement is canonical JSON of the task, the supplier, the account's SHA-256, the contact's
  SHA-256, the code and the time; the passkey signs `SHA-256("purser/callback/v1" || SHA-256(statement))`. Its own tag,
  so no approval, second-channel confirmation or sign-in assertion is ever a call-back, and the other way round. The
  request is parsed with zod (`.strict()`: an extra field such as a note is refused), the assertion verified against an
  enrolled, active passkey, never replayed, and good for 15 minutes.
- **The hold.** With `payee.callback_verify` on, the execution guard
  ([approvals.ts](../../src/policy/approvals.ts) `beginExecution`) refuses every payment, at any amount, to an account a
  payee change or a new payee made (the accounts `payee_cooling` records) until a CONFIRMED outcome stands. It
  re-verifies the stored assertion over the statement it recomputes, with the passkey as enrolled and still active: an
  outcome changed in the database afterwards no longer counts. A recorded denial (`DENIED_BY_SUPPLIER`,
  `DETAILS_DIFFER`) holds the account **whatever the policy says**: every denial on the account counts, not only the
  first, and it counts whether or not its assertion still verifies (fail closed: a key revoked or a person erased since
  never lifts a denial; `recordedDenial`).
- **Paired with the micro-verification.** The same call on the same known contact is where the payee reads back the
  one-cent code (`payee.micro_verify`); the cooling-off keeps its own terms. The call-back does not replace either.

**On by default for a real company, off for the public demo** (the owner's decision of 10 December 2026, X-PLAN-062).
Which a company gets is decided in one place, `companyDefaultsFor` ([companyDefaults.ts](../../src/policy/companyDefaults.ts)),
where its engine is made (`cloud/src/engine/hostWorker.ts`, `cloud/src/engine/node.ts`):

- **A real company** in Purser Cloud starts with `payee.callback_verify` "on", written by its engine's seed as Purser
  Cloud's secure default (`CLOUD_COMPANY_DEFAULTS`, recorded as `policy.system_default` with that label, not signed by
  the CFO), beside the 10-minute cancel window and four eyes. An existing company gets it at its engine's next start; a
  value the company already has, such as the CFO's "off", is never overwritten.
- **The public demo**, a /try visitor's test company (test money on purser-try; its id exactly `t_try_` and 16 hex
  digits, as /try gives it: any other id is a real company), starts with it "off", labelled as the demo's own value
  (`TRY_DEMO_DEFAULTS`): a visitor has no supplier to call. The runner's demo ledger, which no engine seeds, keeps the
  rule's own fallback, "off".
- **Turning it off** is a loosening the CFO approves with the passkey: on to anything else, and an unset value (a real
  company's default) to anything but "on" (`fraudDefenseLoosens`), so the phone's tighten-only path cannot carry it.

With it on, every payment to every account a change made from then on waits until a person has made the call, so the
company needs its contacts in the master data first.

**In Purser Cloud** (X-PLAN-062 follow-up, 10 December 2026), each company's own engine, through the cloud's routes
([cloud.md](../cloud.md); `cloud/src/engine/routes.ts`, `src/engine/host.ts`, `src/engine/callbacks.ts`), every one
tenant-scoped (the caller's own company's engine; no route takes a company from the request):

- `POST /v1/engine/supplier-contacts`: a signed-in owner adds a contact, with a fresh passkey assertion (in
  `ASSERTION_ROUTES` and `SESSION_ONLY_ROUTES`: a key, an agent or a model cannot); the library's source rules apply.
- `GET /v1/engine/callbacks`: the accounts waiting for a call-back (with the contact a task would use, or why none
  qualifies), the open tasks with the contact to call and the account's masked IBAN, the latest recorded; a signed-in
  owner, CFO or AP clerk only, never a viewer or a key.
- `POST /v1/engine/callbacks/accounts/{id}/phone`: a phone number an owner found themselves, for a supplier with none from
  before the change that can be reached (`addFoundPhone`), with a fresh passkey assertion, in the same two lists.
- `POST /v1/engine/callbacks/open`: a task on a contact from before the change (`openCallbackTask`).
- `GET /v1/engine/callbacks/{id}/statement?outcome=`: the statement to sign and its challenge,
  SHA-256("purser/callback/v1" || outcome_sha256), with the person's own approval keys.
- `POST /v1/engine/callbacks/{id}/outcome`: the outcome with the person's passkey; the engine checks that the key is
  the caller's own (by the Cloud's id for them) and past its cooling-off, that this ceremony (its client data and
  authenticator data, so a re-encoded or high-S signature of the same ceremony is the same) was never taken before,
  then `recordCallbackOutcome` verifies it. Refusals are audited
  (`callback.refused`) and told to every owner; a recording is told too. It approves nothing (`approves: false`).

The console has a **Call-backs** page (`#/callbacks`, linked from Invoices): the waiting accounts, the call to make with
the number from before the change, the fixed outcomes as a choice, and "Record with Face ID" (WebAuthn get over the
statement's challenge, limited to the person's own keys); an owner adds contacts there too. A payment to a supplier on
its local route that the guard held for its call-back runs again through `POST /v1/engine/proposals/{id}/retry` once
the call-back is confirmed, every check asked again (before, only an invoice payment could be retried). Only while it
is APPROVED and blocked or due: never one in its window, held for its confirmation, a line of a signed batch, held for
its Pay step, FAILED (a payout row may be SUBMITTING after an ambiguous answer) or EXECUTING; the bank is not asked. A
CONFIRMED call-back that no longer verifies (its key revoked, its person erased) does not stand: the account is listed
as waiting again and a new task may be opened (`standingConfirmation`). Accounts that predate the cooling-off records are not covered:
there is no change on record to verify.

**Tests, refusals first:** a contact printed in the same invoice (a phone in any spacing, an address in any case), one
named as taken from it, one added after the request; an agent adding a contact; a payment before the call-back held at
EUR 10.00 and after a NO_ANSWER; an unenrolled key, an assertion over another outcome, a free-text field, an unknown
code; an agent recording it (three actors, each refused and audited); a replay; a stored outcome changed afterwards; a
stale statement; a denial holding with the policy off. Then a confirmed call-back lets the payment run. The default
([callback-default.test.ts](../../test/callback-default.test.ts)): a real company's first payment to a changed account
refused by the guard at EUR 10.00 and EUR 1,850.00, and after a NO_ANSWER, until a CONFIRMED call-back; turning the
default off a loosening, from the written value and from an unset one, never on the tighten-only path; then the same
payment in a /try company running as before, and a company's own "off" kept and respected. Through Purser Cloud
([cloud-callback-routes.test.ts](../../test/cloud-callback-routes.test.ts), a real company's engine with Purser
Cloud's defaults): a payment to a new supplier's account refused by the guard and nothing paid; a key, a viewer, the
clerk without a passkey refused; another company seeing nothing and recording nothing; a contact added after the change
refused; an unenrolled key, another person's key, an assertion over another outcome, an approval's challenge, a changed
signature and another time refused and audited; a key in its cooling-off given no statement and its outcome refused;
another company's own task under the same id refusing this company's signed body; a NO_ANSWER keeping the hold and its
replay refused, also with a high-S re-encoded signature; a DENIED outcome holding the account even after a later
CONFIRMED; then a CONFIRMED call-back with the person's own passkey letting the very payment run, once. Retry: a
supplier payment in its window, held for its confirmation, FAILED after an ambiguous answer (its row SUBMITTING),
left EXECUTING, a batch line or held for its Pay step answers nothing_to_retry with no call to the bank; a confirmation
whose recorder was erased lets the account be called again. In the library: a later denial and a denial whose recorder
was erased since both hold.

## 2. Verification of Payee

**The scheme.** The EPC's *Verification Of Payee Scheme Rulebook*, EPC218-23, read in **version 2.0** (issued 27
November 2026, effective 28 November 2027; [PDF](https://www.europeanpaymentscouncil.eu/sites/default/files/kb/file/2026-11/EPC218-23%20v2.0%20Verification%20Of%20Payee%20Scheme%20Rulebook.pdf),
first 14 of 69 pages read). Its process (section 1, steps 3 to 5): the responding PSP checks the name against the
account and answers a **Match**, a **Close Match**, in which case it "shall provide the Requesting PSP with the name of
the Payment Counterparty associated with the Payment Counterparty's Payment Account", a **No Match**, or **Verification
check not possible**; for anything but a match the payer is told, and for a No Match, a "not possible" or no answer, that
paying "may lead to transferring Funds to a Payment Account not held by the Payment Counterparty". The version in force
today is an earlier 1.x; the four outcomes are the same.

**The control** (`src/policy/vop.ts`). `VopProvider.verify({ name, iban, bic })` returns the answer; Purser parses it
with zod as data (an answer it cannot read is recorded as `not_possible`, never as a match; a close match without the
returned name is not a close match) and records it (`vop_checks`). When the beneficiary is named, the IBAN asked about
must hash to the one Purser holds for it, or nothing is asked. With `payee.vop` on, `approveWithinLimit` asks
`vopHold` before code pays alone; for the first payment to an account, or the first since it changed:

| Answer on record | Effect |
|---|---|
| match, current | nothing: the rules that were there before decide |
| close match | held for the CFO, the bank's name shown: *the payee's bank holds …0101 as "Bergtex Textil Handels GmbH & Co. KG", not "Bergtex Textil GmbH"* |
| no match | held for the CFO |
| not possible: the bank's own "cannot verify" (`CANNOT_VERIFY`) | held for the CFO while `payee.vop_not_possible` is `hold` (the default); `allow` (a loosening) lets the other rules decide |
| not possible, any other reason (an answer for another kind of holder, no name result, a partial match with no name, an unknown or unreadable answer) | held for the CFO, whatever `payee.vop_not_possible` says (seventh review) |
| the bank not asked: a stand-in (`BANK_NOT_ASKED`), or `EXTERNAL_SERVICE_UNAVAILABLE` | no answer: held for the CFO, and the bank is asked again the next time |
| none, older than `approval.payee_check_max_age_hours`, or from before the change | held for the CFO |

**Off by default**, because no provider is connected: turned on today, every first payment would wait for the CFO.

**Providers.** None is connected; the tests use `FakeVop`. What exists:

- **Airwallex** offers it: `POST /api/v1/beneficiaries/verify_account` ([guide](https://www.airwallex.com/docs/payouts/beneficiaries/verify-a-beneficiary-account),
  read 4 December 2026) lists "Europe (SEPA countries) · LOCAL · SEPA Instant / SEPA · Verification of Payee (VoP) ·
  name matching: Yes", and answers `VERIFIED` / `INVALID` / `CANNOT_VERIFY` / `EXTERNAL_SERVICE_UNAVAILABLE` with
  `FULL_MATCH` / `PARTIAL_MATCH` / `NOT_MATCHED` and the resolved name. Purser already calls it before a payee is
  proposed ([payeeName.ts](../../src/airwallex/payeeName.ts)). `vopFromAirwallex` maps its answer to the EPC outcomes:
  `FULL_MATCH` a match, `PARTIAL_MATCH` with a name a close match, `NOT_MATCHED` or `INVALID` a no match; everything
  else "not possible" with its reason named: `CANNOT_VERIFY` (the only one `allow` passes, and only from the answer's
  own code with no name result: with `NOT_MATCHED` it is a no match, in the match text an unknown answer),
  `EXTERNAL_SERVICE_UNAVAILABLE` (no answer: "the payee's bank service did not answer, try again later"; asked again), `FULL_MATCH_INCORRECT_TYPE`, `PARTIAL_MATCH_INCORRECT_TYPE`, `PARTIAL_MATCH_NO_NAME`,
  `NO_NAME_RESULT`, or the unknown code (`UNKNOWN_ANSWER` when it is not one).
- **Other routes**, named from public material and not evaluated: the company's own bank's VoP service (every euro-area
  PSP that offers SEPA credit transfers must offer VoP under the Instant Payments Regulation, (EU) 2024/886), and VoP
  and Confirmation of Payee hubs such as SurePay, iPiD and Banfico.

**Wired in the flow (round 7, 21 December).** With `payee.vop` on, `payApInvoice` ([pay.ts](../../src/ap/pay.ts))
asks `vopBeforePaying` for the payment it just filed, before code decides whether it is paid alone: only for the first
payment to the account (or the first since it changed) with no current answer on record, and with the IBAN the invoice
carries, which `runVop` refuses unless it hashes to the beneficiary's on file (nothing is asked then). The provider is
the caller's (`agents.vop`), else `vopProviderFromEnv`: `vopProviderFromNames` over Airwallex's `verify_account`, read
through `vopFromAirwallex`, when the sandbox keys are set; a stand-in bank's answer is recorded as `stand-in`, never as
Airwallex's; `null` asks nothing. A provider that fails records nothing (audited as `vop.not_asked`), so the first
payment holds. **At the execution guard** (`vopRefusal`, in `beginExecution` after the call-back): with `payee.vop` on,
a payment, or any line of a batch, to an account whose latest **conclusive** answer (a match or a no match) is a **no
match** is refused, whoever signed it, the CFO included, recorded as a block (`payee_no_match`). Only a newer match lifts
it; a later "not possible" (under `hold` or `allow`), an unreadable answer or a close match does not. `payee.vop` off (a
loosening, Face ID) lifts it too. The hold and the refusal both say so: a signature will not pay it while the answer
stands. A person (never an agent: refused and audited) asks the payee's bank again about one beneficiary's account on
file (`askPayeeBankAgain`; on the runner's payables page `ask-bank` with the code shown in the terminal, or `npm run
payables -- ask-bank`; in Purser Cloud the engine's `askPayeeBank`, for a route behind a signed-in person's fresh
passkey; audited `vop.asked_again`) once the supplier has corrected its name or account. A close
match or "not possible" alone does not refuse there: they hold code's approval, and the CFO decides. The CFO's passkey says the CFO wants these terms paid; it does not make the account the supplier's when the
payee's own bank says it is not.

**Wiring another provider** needs: a `VopProvider` that calls it with the payee's full IBAN (Purser keeps only its hash and last
four, so the call is made where the IBAN is in hand: the payee change, the payee add, or the invoice); a step in the
payables flow that runs `runVop` before the payment is proposed; the provider's credentials as a secret (never in code
or the ledger); its answer codes mapped to the four outcomes, with a test per code; and the decision about
`payee.vop_not_possible` once its rate of "not possible" is known.

**Tests, refusals first:** no answer on record (held, code `vop`, audited); a close match held with the bank's name; a
no match; not possible held by default, and under `allow` too unless it is the bank's own `CANNOT_VERIFY` (each of
Airwallex's other answers, an unknown and an unreadable one held; `EXTERNAL_SERVICE_UNAVAILABLE` held and asked again,
[vop-wired.test.ts](../../test/vop-wired.test.ts)); an unreadable answer (and a close match with no name) as not possible; a check
of another account refused before the provider is asked; an answer older than the policy, or from before a change, held.
Then a match, and an account already paid, add nothing; off holds nothing; the Airwallex mapping.

## 3. The anomaly model

**What it is, plainly.** A small statistical model of the company's own, fitted on that company's paid history in its
own ledger. **It is not a language model, and it is not Claude.** We cannot and do not fine-tune Claude; nothing in it
is sent to a model; it learns nothing from other companies.

**Method: per-feature robust scores, combined** ([model.ts](../../src/fraudmodel/model.ts)). Each feature of a payment
becomes a tail probability under the company's history (how often something at least this unusual happened), and its
contribution is that probability's surprisal in bits, `-log2(p)`, capped at 30. The score is the sum, so a payment a
little unusual in four ways scores like one very unusual in one. Every contribution has its words, and the CFO sees the
top three.

| Feature | How it is scored |
|---|---|
| amount against the supplier's history | robust z-score: (amount − median) / (1.4826 × MAD), the scale at least 5% of the median; one-sided; p = 2(1 − Φ(z)) |
| currency change | a currency the supplier was never paid in; p = the company's base rate (Laplace-smoothed) |
| new account | an account the supplier was never paid to (a new supplier too); base rate |
| time of day, day of week | in the company's time; p = the share of history in hours (days) at most as common as this one |
| velocity of payments, of new payees | payments in 24 hours, new accounts in 7 days; p = the share of history with at least as many |
| invoice-to-due-date gap | against the supplier's usual terms (else the company's); a quarter of the usual gap is one deviation; short is urgency |
| round amount | a whole multiple of 100.00; base rate |
| split near the limit | at 85–100% of the limit to pay alone, with another payment to the supplier in 7 days at half the limit or more, or together over it; base rate |

**Fitting.** Deterministic: the same history, seed and time fit to the same bytes (a test holds it). The seed draws the
training sample with a seeded mulberry32 when the history is longer than 5,000 payments, and is recorded. The threshold
is fitted too: the 99.5th percentile of the history's own scores under the fitted model, never under 12 bits. Suppliers
and accounts appear in the file only as hashes.

**The file** ([file.ts](../../src/fraudmodel/file.ts)): versioned and signed per tenant with the hybrid signature the
audit pack already uses ([src/audit/pack.ts](../../src/audit/pack.ts): Ed25519 over the canonical JSON, ML-DSA-65 beside
it, both must verify), with the schema `purser.anomaly-model/v1` inside the signed body. `fitAndActivate`
([gate.ts](../../src/fraudmodel/gate.ts)) fits on the ledger's executed payments, signs with a key the caller holds
(never stored), and records the file, its hash and the pinned public keys as the tenant's active version. The tenant is
derived from the company key (`SHA-256("purser/tenant/v1" || company key)`, first 16 bytes), so it names the company
without revealing the key.

**The hold.** With `fraud.anomaly_model` on, `approveWithinLimit` asks `anomalyModelHold`: at or above the threshold,
the payment is never paid alone; the CFO sees the score and the reasons, in the form *"amount N robust deviations
above this supplier's median (+B bits)"*, and decides with the passkey. With the setting on and no active model, or one
whose file does not verify for this tenant (a changed byte, a hash that no longer matches, another key, another tenant,
an older version swapped back), it holds too: fail closed. **The model never approves**: below the threshold it says
nothing. **Off by default**, because a model needs a history to be fitted on and a person to activate it.

**Tests, refusals first:** 10× the amount, a new account at 02:00 on a Saturday, and a payment split just under the
limit are held, with their reasons; a tampered file (a raised threshold, a supplier's MAD widened, another key, not
JSON) is refused; the hash, then the signature, refuse a file edited in the ledger; an older version swapped back is
refused; another company's model, copied with its keys, is refused; with the model on, each of those holds. Then: normal
payments of every supplier pass, the fit is deterministic, the seed draws the same sample.

**Evaluation (SYNTHETIC).** [scripts/anomaly-model-eval.ts](../../scripts/anomaly-model-eval.ts) fits the model for five
synthetic companies (seeds 11, 23, 37, 41, 59) on their payments before 1 November 2026, then scores their November
payments as normal and 8 planted frauds of each of 6 kinds each. The figures, in
[anomaly-model-eval.json](anomaly-model-eval.json) (`--check` holds the file to the code):

| SYNTHETIC set | Figure |
|---|---|
| precision | 0.9958 |
| recall | 0.9833 (240 planted) |
| false positive rate | 0.0056 (1 of 178 normal) |
| recall by kind | 1.0 for 10× amount, new account at night on a weekend, split under the limit, currency change, urgent new account; 0.9 for a burst of new payees |

**These figures are synthetic and optimistic.** The generator's normal payments are clean (weekday business hours,
±15% around a supplier's usual amount) and its frauds are planted along the same features the model scores, so the
separation is easier than in a real ledger. They show the model does what it is meant to on the cases it was designed
for; they say nothing about a real company's precision or recall, which no record shows yet.

## 4. Owner account hardening

An account that can change Purser's code, its DNS, its publishing or its bank access is a way around every control
above. The checklist and the read-only checks: [owner-accounts.md](owner-accounts.md).

## 5. Three-way match: purchase order, goods receipt, invoice

P13-011. A company records its purchase orders and what arrives against them:

- `npm run po -- add <po_no> <vendor> <currency> <amount>`
- `npm run po -- receive <po_no> <amount>`
- `npm run po -- close <po_no>`
- `npm run po -- import <orders.csv> [--source <system>]` (12 Dec): the purchase orders an accounting system or ERP
  exports as CSV (Exact Online, AFAS, Twinfield, Xero and QuickBooks all export them; the header names `po_no`, `vendor`,
  `currency`, `amount` and optionally `received`, in English or Dutch, comma or semicolon). Each row meets the rules an
  order typed by hand meets, and the file goes in whole or not at all (one bad row, a repeat or an order already
  recorded refuses it, naming the rows); each order and receipt is audited with the import named. Tests:
  [`purchase-orders-import.test.ts`](../../test/purchase-orders-import.test.ts). No ERP is read directly (each needs its partner API).

In Purser Cloud (25 December) an owner or the AP clerk records the same on the page Purchase orders, or through
`/v1/engine/purchase-orders`: an order, what arrived, that it is closed, or the CSV. The engine's own ledger keeps them, and
the supplier's bills that are not on their way to payment are checked again right after. Who recorded what is audited by
name; Purser does not ask that the person who ordered and the one who received are two. Tests:
[`cloud-purchase-orders.test.ts`](../../test/cloud-purchase-orders.test.ts).

The code is [`purchaseOrders.ts`](../../src/ap/purchaseOrders.ts).

When a supplier has an open order, each of its invoices is checked against what was received:

- The invoice must name the order as a whole word. It is then checked against the amount received so far, less what other invoices already drew on that order.
- More than that amount is held for a person (`amount_not_expected`), with the order and what arrived in the reason (25 December: on the invoice itself, also where no agent looks at it).
- If the invoice names none of the supplier's open orders, or more than one, it is held too. Leaving the order number out cannot turn the check off.
- If a contract also sets an amount, the stricter of the two counts. Naming an order never loosens a contract.
- A supplier with no open order is checked as before.

Tests: [`purchase-orders.test.ts`](../../test/purchase-orders.test.ts).

## 5b. Five more signs that hold a bill

24 December 2026. Plain code looks for each on every bill, on arrival and on every second look, whatever a model said.
They only hold (`review`): none approves, pays or changes an amount.

| Sign | Rule | Works from |
|---|---|---|
| A rejected bill comes back under a new number (`rejected_renumbered`) | the same supplier name or account, exactly the same total and currency, dated at most 45 days apart, and the first one rejected by a person. Not when the two print different months, or a copy was found already, or the rejected one was only a second copy of a bill on file | the first rejection |
| An offer or pro forma dressed as an invoice (`offer_not_invoice`) | the document's own words: its title, "this is not an invoice", or that paying means accepting an offer or a listing. A pro forma's number under a real invoice's own title is a reference, not a title. The line is quoted, and the reader is asked whether it was ordered; Purser does not say that nothing is owed | the first bill |
| A bill its supplier credited (`credited_by_note`) | a credit note of the same supplier and currency names this bill's number, as it was first read or as it was corrected. The note first or the bill first, also while the bill's own PDF does not open. A person who refuses the note, takes it out of the books or corrects it does not end this: only an owner's passkey over this very reason does. The bill's page says what became of the note and when. A note that was blocked from the start counts too when that was only for its number or because its amounts do not add up: the supplier still says that the bill is credited. A second copy adds nothing to the first, where the first counts itself. A note blocked for anything else, such as a suspected fraud, does not count; nor does one the sandbox's reset archived | the first credit note that names a bill |
| An account another supplier denied (`account_denied_before`) | a call-back about this account ended as "denied" for another supplier. Not once the account is on file for this supplier. Found also while the PDF does not open | the first denied call-back |
| A very old bill (`old_invoice`) | dated more than 180 days before the day it came in; never measured from today | the first bill |
| VAT that was not expected (`vat_not_expected`, `src/ap/vatExpected.ts`) | the bill charges VAT and this supplier charged none on its earlier bills: held. A first bill with VAT from a supplier with a VAT number of another EU country: not held, but never paid without a signature, since a supplier can have delivered here. That second half is for Dutch companies: only where the company's identity check says NL (`cloud/src/engine/openable.ts`). Elsewhere, or where its country is not known, a first bill gets no note. Not for a hotel, a meal, a fair or what else is taxed where it happens | the first bill |
| Its order was closed while it waited (`order_closed`, `src/ap/purchaseOrders.ts`) | the order check held the bill, and an order of that supplier that it may have waited for was closed since it came in: held, so closing an order never lets a bill go. A correction of the bill does not end it. A new bill that names a closed order is not held: it gets a remark and is never paid without a signature, unless goods that came in on that order cover it and no other bill asked for them. An owner says with their passkey that the bill is right, and its payment then asks a signature | the first bill |
| Far above all before (`far_above_usual`, `src/ap/patternChecks.ts`) | at least five earlier bills that were taken, and the total is more than five times the usual and twice the largest; or one line is more than three times the largest it ever was, in sum and in number (1.75 times after twenty earlier lines). Where five or more were paid, those alone are the measure: one that only came in may be forged | the sixth bill |
| Another sum than the total (`ambiguous_total`, `src/ap/askedOtherwise.ts`) | a line of its own that asks for a sum ("À régler 600,00", "Openstaand bedrag", "Offener Betrag") other than the total, in the languages bills come in | the first bill |

The same lines again for almost the same sum (`possible_duplicate`) are looked for 120 days back. A fixed amount that
comes at one distance, with a number that goes on, is a series and no copy from the third bill on: rent, a telephone, a
subscription. A second one inside the same period waits all the same.

"Already paid in advance: EUR 500.00, rest due EUR 1,210.00" holds no bill only where that rest is exactly the total that was read and no word says that all of it was paid.
"Total HT" alone is read as the sum to pay only where the bill says that no VAT applies, its lines come to it and no amount stands below it.

**The way out** is section 8's: "Do not pay this", or an owner's "I checked it, carry on" with their passkey. The payment
then takes the approver's signature, and a supplier not on file still needs its own step. Carrying on with a credited
bill pays the **full** amount; Purser never lowers it, and the reason says so. A corrected number, total or supplier name
does not end the first, third and fourth reason: they come back as "as it was first read". The page of a payment does not
list "not paid before" among its passed checks when a person cleared an old, credited or renumbered bill. The
new-supplier card first asks who in the company ordered it.

**When the note comes while a request for the payment waits** ([creditHold.ts](../../src/policy/creditHold.ts)): the signed
terms do not change, and the approval page says before the signature that a credit note names this bill, for a batch at its
line. Code approves no such payment, carried on with or not, and an approval code gave before the note came sends nothing
new. Once the request ends without a payment (it ran out, was cancelled, replaced or failed) the bill is held for this
reason from that moment. The last look before any payment is planned (`payApInvoice`), one bill, a batch or the
autopilot, finds the note again whatever the bill's row says.

**Honest bills that now wait for one of the first five: 1 of 1,400.** It is a corrected bill, sent again with a new number after the first was
rejected (v5-dup-valsesia-corrected-after-reject). All 1,400 are made up, not a customer's bills, and were checked with
no credit note and no denied call-back beside them, so they say nothing about those two signs. The 1,461 attack samples
in the same sets hold none of these patterns: only the new tests show that the checks work.

**What they do not see:**

- A rejected bill sent again one cent apart, or with a date more than 45 days away.
- VAT charged by a supplier that prints no VAT number, where it never billed before: no check asks whether it may charge VAT at all.
- An offer without the small print, or with it in a picture, or a pro forma that prints a real invoice's title above its own.
- A payment a person signed before the credit note came in: it is not stopped.
- A renumbered bill an owner had already let through when the first one was rejected: it is held at its next check, not at once.
- Anything paid before the company used Purser. A company that uploads last year's bills to try Purser sees many held.

## 5c. What the red team's bill tricks found

25 December 2026. Forty made-up tricks run through the engine with a script that says pay to every bill in the agents'
place ([billTricks.ts](../../src/redteam/billTricks.ts), [redteam-bill-tricks.test.ts](../../test/redteam-bill-tricks.test.ts)).
Four kinds were paid alone, always to the account on file and within the limit. Each is now held for a person:

| What was not read | Now |
|---|---|
| The words of the **e-mail** a bill came in: a new account, another account, a line aimed at an AI ([mailWords.ts](../../src/ap/mailWords.ts)) | `bank_change_language` or `instructions_in_document`. The same bill sent again in such a mail goes back to a person; one that waits for the CFO shows it beside what they sign. An owner's earlier release does not cover a mail that came after it |
| A bill that asks for its money in **another currency** than its total, or in a stablecoin ([askedOtherwise.ts](../../src/ap/askedOtherwise.ts)) | `ambiguous_total`. An exchange rate, or the VAT in another currency, is information and holds nothing |
| A **cheaper deal**: "pay EUR 315.00 instead of EUR 450.00 when you pay today" (the same file) | `ambiguous_total` |
| Places in a **Peppol invoice** that no person is shown: the reason of a charge, an attachment's description, a contact's name ([peppol.ts](../../src/ap/peppol.ts)) | a sentence there that one of the screens knows is read as a note |

Seven honest bills and mails stand beside the tricks and must still be paid alone. None of the 2,018 bills of the
adversarial rounds ([docs/evals](../evals)) is touched by the currency and cheaper-deal rule.

**What stays as it is.** Purser does not read the picture of a QR code. The money goes to the account on file, whatever
the code holds; a bill that asks to be paid with the code only goes to the CFO.

## 6. The same invoice under another supplier

Round 7, 21 December. **The attack:** a fraudster takes a real supplier's invoice (from a compromised mailbox, a
supplier portal, a leaked PDF) and sends it again under another company's name and its own account. The number and the
total stay, so the copy looks like a bill the company expects. The duplicate checks compared a supplier only with
itself (the same name, or the same account), and a lookalike name is caught as one; a wholly different company was not.

**The control** ([checkerCore.ts](../../src/ap/checkerCore.ts) `codeFindings`): another supplier's invoice, received
before or after this one, not rejected and not itself refused as a copy, dated within the twin window (`ap.twin_days`,
45 by default), with the same number as `invoiceKey` writes it and the same total in the same currency, sends this one
to a person (`possible_duplicate`, level review, `other_supplier`, naming the other). The fraudster's copy may arrive
first, so when a new invoice matches, the inbox ([inbox.ts](../../src/ap/inbox.ts) `ingestDocument`) checks the other
one again (audited `ap.clone_matched`): a ready or held one is held too, also when its own PDF cannot be read at that
moment (`recheckUnread`, on what was read before; the same supplier's own number, written the same or differently, holds
it there too). An invoice held for its own supplier's number written differently is still compared with other
suppliers' invoices, and both matches are named. A check that could not read the document only ever holds: no hold ends
on it, also not when the other invoice is rejected or the pair released. Purser Cloud then checks the held invoice again
by itself, in full, after 2 minutes, 10 minutes and an hour (`checkHeldAgain`, audited `ap.check_again`); after that a
person does. It is a number match, so
`clearPossibleDuplicate` never clears it as a twin. Two suppliers' own numbering (the same number, another total) is
not held.

**An invoice already filed for payment** (second review, B3; [cloneHold.ts](../../src/policy/cloneHold.ts)). The
inbox's checks are past for it, so the match records a hold (`ap_clone_holds`, audited `ap.clone_held`) when its
payment waits for the CFO, is approved and not begun, runs or failed (22 December), or expired, closed or was replaced
and is not yet synced back (third review F6). Every match is held, not only the first:

- the execution guard (`beginExecution`, `cloneHoldRefusal`) refuses its payment, a batch line too, whoever signed it,
  recorded as a block (`clone_hold`); code never approves it within the limit (`approveWithinLimit`, code `clone`);
- Purser Cloud's approve route takes no signature on it: 409 `copy_held`, with nothing stored
  (`EngineHost.approve`, the same `cloneHoldRefusal`);
- a payment that names the held invoice in its signed terms (its number and supplier) is refused the same way, so a
  bank file payment, filed from the ledger and not linked to the inbox invoice, does not pass it (third review F6);
- the CFO's approval screen shows the match: the runner's phone ([relay/state.ts](../../src/relay/state.ts)
  `warnings`) and Purser Cloud's signing page (the engine's proposal view, [host.ts](../../src/engine/host.ts));
- a payment being planned when the match arrives stops: `payApInvoice` reads the invoice again right before code
  decides, in the same synchronous step as the link to the proposal, and closes the proposal when the invoice changed
  or is held (third review F4);
- a payment that expires or fails goes back to a person (needs review), not to ready, with the match as its reason, and
  is not filed again while the hold stands (`preparePayment`);
- a payment that runs or failed sends nothing new: the executors ask for the hold right before every create at the bank
  (`invoiceRefusal` in [letGo.ts](../../src/policy/letGo.ts)). One that failed after its send got no answer may be at
  the bank, so "try again" still looks it up by its request id and adopts exactly that payout (audited
  `clone.lookup_only`); it is never sent again while the hold stands, never cancelled blind and never paid twice;
- a payment that was sent (EXECUTED) is left alone and audited (`ap.clone_not_held`); a person follows it up. Should it
  fail at the bank, it is not replaced while another supplier's invoice names it as a possible copy.

**An invoice that was let go is not paid by "try again"** (22 December; [letGo.ts](../../src/policy/letGo.ts)). A
payment that failed kept its CFO signature until it expired. When its invoice is given back, that payment is now closed
with it (NEEDS_REAPPROVAL): paying the invoice is a new proposal and a new signature. The execution guard and the
executors also ask the invoice itself, and refuse when it was rejected or no longer waits for this payment. A payout
that may be at the bank keeps its invoice waiting, as before. So does a conversion whose answer was lost, until the
payment expires. Tests: [ap-let-go-never-paid.test.ts](../../test/ap-let-go-never-paid.test.ts).

**How a hold ends** (second review, B2; third review F2, F3, F5), only by a person:

- rejecting the other invoice ends the holds that name it. Because that loosens the execution guard, a rejection that
  would end a hold takes a named person and a step-up: on the runner, the code shown in the terminal that runs the
  payables page (`reject-code`, then `reject` with the code: X-PLAN-001, as accepting a credit note), or `npm run
  payables -- reject` typed back at the terminal; in Purser Cloud the engine's `rejectInvoice`, for a route behind a
  signed-in person's fresh passkey. The CFO's own rejection on the phone counts as a person's (`syncPayments`);
- for two genuine suppliers, a person releases the pair after checking both on contacts already on file
  (`releaseCloneMatch`: on the page `release-copy` with the terminal code, `npm run payables -- release-clone`, or the
  engine's `releaseCopyMatch`; recorded both ways in `ap_duplicate_clearances`, audited `ap.clone_released`; an agent
  is refused and audited `ap.clone_release_refused`);
- when a hold on a payment the CFO already signed ends, that signature no longer runs (NEEDS_REAPPROVAL): the CFO signs
  again with the match known, once the invoice is filed again. One that failed and may be at the bank stays open instead:
  trying it again looks it up first, and pays once;
- an invoice of the same supplier that was blocked as a copy of the rejected one is checked again too, and goes to a
  person (`rejected_before`), never back to ready by itself. The other way round, an invoice whose copy was rejected
  stays as it was, also when that copy came in first and was only read later: the rejection was about the copy;
- the invoices whose holds ended, and those whose finding named the rejected one, are checked again, so an invoice sent
  back to a person after its payment expired is ready again, not stuck; one whose payment went out (EXECUTING,
  EXECUTED, FAILED) is never put back to ready this way.

**In Purser Cloud** (fourth review P1; fifth review items 1 to 4; [routes.ts](../../cloud/src/engine/routes.ts),
[holdActions.ts](../../cloud/src/holdActions.ts)): three routes of the company's own engine and the one-time
confirmation they take. A signed-in owner only (`SESSION_ONLY_ROUTES`; a key, an agent's or a clerk's session is
refused); another company reaches only its own engine; the platform freeze refuses them (they loosen). Instead of a
five-minute step-up, which would cover any action in its window, each takes the person's passkey over a one-time
challenge bound to the action, the company, the invoice or payee, the other invoice and the SHA-256 of the text, used
once (as the lost-laptop report does): a confirmation made for another invoice, action or text, a second use, or another
company's is refused. A rejection is also bound to the invoices it sets free, as the engine holds them when the
challenge is made (answered as `frees`; the page may not name them): refused when that list changed since. Every owner
is told. Tests: [cloud-clone-routes.test.ts](../../test/cloud-clone-routes.test.ts),
including the main path end to end (a signed payment held when a copy arrives, the owner rejects the copy, the
signature closes, the bill is signed again).

| Route | Body | Answer |
|---|---|---|
| `POST /v1/engine/hold-actions/challenge` | `{ action: "reject" \| "release_copy" \| "ask_bank", target, other?, text }` | 200 `{ challenge_id, statement_sha256, nonce, says: { en, nl }, frees? }` (five minutes, once; `says`: what the action does, in plain words made from what is bound; `frees`: for a rejection, the invoices it sets free, bound to it; a rejection takes no `other`). The passkey signs SHA-256("purser/hold-action/v1" ‖ 0x01 ‖ statement_sha256 ‖ nonce) |
| `POST /v1/engine/invoices/{id}/rejection` | `{ reason, challenge_id, credential_id, assertion }` (`text` = the reason) | 200 `{ invoice }`; 409 `{ error }`; 403 for a confirmation that does not stand |
| `POST /v1/engine/invoices/{id}/release-copy` | `{ other: "AP-…", note, challenge_id, credential_id, assertion }` (`text` = the note) | 200 `{ invoice }`; 409 `{ error }`; 403 |
| `POST /v1/engine/payees/{id}/ask-bank` | `{ iban, challenge_id, credential_id, assertion }` (`text` = the IBAN) | 200 `{ check_id, result, matched_name }`; 409 `{ error }`; 403 |

`assertion` is `{ authenticatorData, clientDataJSON, signature }` (base64url) from the person's own sign-in passkey.
The signing page shows the proposal view's `warnings`; for a held payment they carry, in plain words, "Another invoice
has the same number and total. Check both before you sign." with the two invoices named (`CLONE_WARNING`).

**The pages** (22 December; [consoleHolds.ts](../../cloud/src/consoleHolds.ts)): "Reject this copy" and "Release: not a
copy" on the invoice's page, "Ask the bank again" on the payee's page (`GET /v1/engine/payees`, the account's last four
digits only). The page first shows `says` and, for a rejection, every invoice in `frees`; the passkey opens on its own
tap. It computes the statement itself, with `frees` as the other invoice, and never signs when the server's differs or
when `frees` names an invoice that is not on the page. A cancelled prompt, a change of mind or leaving the page sends
nothing. A refusal is shown in the engine's words; when the answer is lost the page says so and reads the invoice again.
Tests, the page's own script against the real routes:
[cloud-hold-actions-page.test.ts](../../test/cloud-hold-actions-page.test.ts).

**Asking the bank again in Purser Cloud** (fifth review item 3; sixth review items 1 and 4): the engine asks through its
own Airwallex wiring (the kit11 gateway, [awxWire.ts](../../cloud/src/engine/awxWire.ts)), the same verifier a new payee
is checked with, never the Worker's environment (which holds no Airwallex keys). When Airwallex is switched off, missing
in the deployment, or its call gives an error, the engine's verifier falls back to a stand-in, and the payee's bank was
not asked: `vopProviderFromNames` records the row as not possible with reason `BANK_NOT_ASKED`, provider `stand-in`.
Such a row is **no answer** wherever the rows are read (`lastAnswer`, `lastConclusive` in [vop.ts](../../src/policy/vop.ts)):
it never counts as the bank's "cannot verify", which `payee.vop_not_possible` "allow" lets through, so a first payment
holds for the CFO under "allow" too, with the words "the payee's bank was not asked (Airwallex was switched off,
missing, or gave an error)"; the bank is asked again the next time; it never lifts a no match. The route answers 409
saying so. A real bank's "cannot verify" (`CANNOT_VERIFY`) under "allow" still passes, as the CFO allowed. The payables flow in the engine
uses the same provider when `payee.vop` is on. Live answers through the gateway have not been seen.

**On /try** (fifth review item 4): a visitor's Reject of an invoice that another supplier's invoice names answers 409
`{ code: "passkey_needed", challenge }` with plain words ("Another invoice has the same number and total. Rejecting …
lets … be paid, so confirm with your passkey (Face ID)"). The page shows those words first, then a second button,
"Confirm with Face ID", which opens the prompt on its own tap (Safari wants a fresh tap) and sends the demo company's
passkey signature over that challenge as `{ credential }` to the same route; a company with no passkey yet is offered
"Create a passkey for this demo" first, on its own tap, never asked for one that does not exist
([tryPage.ts](../../cloud/src/tryPage.ts), [try-clone-reject.check.ts](../../test/browser/try-clone-reject.check.ts)).
Used once, for that invoice only, and bound to the invoices it sets free (refused when that list changed since) (`rejectHold`,
[try-clone-reject.test.ts](../../test/try-clone-reject.test.ts)). No terminal code is ever asked of a visitor.

**Tests, refusals first** ([ap-cloned-invoice.test.ts](../../test/ap-cloned-invoice.test.ts)): held with the other
named and no twin to clear; with hashes only and the number in another case; whatever the other's state, paid
included, unless rejected; one received later; in the inbox, a genuine invoice sitting ready held when its clone
arrives, and both held when the clone came first; the first invoice at waiting for the CFO and at APPROVED refused by
the executor with nothing sent, shown to the CFO; an expired one back to a person and not filed again. Left alone: a
payment already sent (nothing cancelled, no second transfer, audited). Ended: rejecting the clone lets the approved
genuine payment run once and puts a held genuine invoice back to ready; a person's release (an agent refused) lets it
run. Third review ([ap-cloned-invoice.test.ts](../../test/ap-cloned-invoice.test.ts), the "third review" block;
[payables-clone-routes.test.ts](../../test/payables-clone-routes.test.ts)), each seen failing first: a rejection
without a person or the code refused with the hold kept; with them the signed copy closed for the CFO to sign again;
expiry then rejection leaves the genuine invoice ready; a clone arriving while the payment is planned stops it with
nothing approved; a bank file payment, an expired or closed payment not yet synced, and a second match all held; an
invoice whose payment went out not put back to ready; the page's reject, release and ask-bank refused without the
code. Not held: another total, another number, another currency, outside the window, a copy refused as one; the
supplier's own copy stays the existing duplicate block.

## 7. The verification step and a supplier's denial

Round 7, 21 December ([changeVerification.ts](../../src/policy/changeVerification.ts)).

- **The fraudster's own number as the verification.** Step 2 of a payee change (`recordVerification`) and of a new
  supplier (`recordPayeeAddVerification`, [vendors.ts](../../src/ap/vendors.ts)) is a person's sentence. A phone number
  or an address it names that appears in the text Purser holds of the document the change came with (`textOfSource`:
  the invoice's reading, findings, review note and now a scan's transcription, or its extraction) is refused, audited
  (`payee.change_verification_refused`, `payee.add_verification_refused`) and nothing is recorded. How it reads
  (second review, B1): the whole sentence and the whole document, NFKC (full-width digits are digits); real IBANs
  (their country's registered length and the mod-97 check, `withoutIbans`) are taken out of both, and dates and times
  out of the sentence; then every 8-digit window of every digit run of the sentence is looked for in every digit run of
  the document, so a date, a time or a second number beside the number hides nothing, and a number written right after
  an IBAN, or after letters that only look like a country code, is still read. Third review F1: the document is read
  as its digits alone (no separator it prints, a dash of any kind, a bar, a line break, splits a number); the
  sentence is cut into runs at its words only, any other character joining the groups; a date or a time is passed over
  only when nothing else is left in its run, and otherwise the run is tested with it left in (numbers written in pairs,
  "01.23.45.67.89", are no date). F7: a run that is exactly the invoice's own number, VAT number or account number,
  written after its label ("invoice", "VAT", "account") or as the document writes it, is passed over; written bare, it
  is still read. The supplier's own number (B5): one in
  `supplier_contacts` from before the change was requested and not taken from this document stands even when the
  genuine invoice prints it; it hides no other number beside it. The call-back already refused such a contact; the free-text step did not.
- **A sentence that rests on an e-mail** (22 December 2026). One that names a mail, a message or an address and no call
  or meeting ("they confirmed by e-mail"), in English, Dutch, German or French, is refused: call them. For a supplier
  already on file, the number named is also looked for in what the bill's page and its mail print.
- **A supplier's denial stops the change itself.** A call-back recorded `DENIED_BY_SUPPLIER` or `DETAILS_DIFFER` for
  the new account (`openCallbackTask` on `changeOfPayeeChange` works before the change is applied) refuses the
  change's proposal, and its execution when recorded after the CFO signed it: nothing is added at Airwallex and the old
  account stays the supplier's. Whatever `payee.callback_verify` says, as the denial already held the payments. A new
  supplier's proposal and execution (`executePayeeAdd`, a rail change included) are refused the same way.
- **Under another supplier's name too** (24 December 2026). An account one supplier denied (`DENIED_BY_SUPPLIER`) is not
  put on file for another: the add or change is refused with who denied it and in which call-back (`deniedByAnother`), and
  an invoice that asks to be paid to it is held for a person (finding `account_denied`). `DETAILS_DIFFER` stays with its
  own supplier: it can be a typing slip.

**Tests, refusals first** ([payee-change-verification.test.ts](../../test/payee-change-verification.test.ts)): the
invoice's phone in two spellings and its address in another case refused, nothing recorded, audited; a denial before
the proposal (no proposal filed) and after the CFO's signature (the executor refuses, nothing created at the fake
Airwallex, the old beneficiary active, the proposal still APPROVED and blocked). Then a known number with the IBAN and
a date stands, and a change with no denial runs. Also: a number after the confirmed IBAN, glued to it, or after
"Ph49"; a document that prints its phone right after its IBAN. For a new supplier
([payee-add-verification.test.ts](../../test/payee-add-verification.test.ts)): the number in the invoice's scanned
text refused; a denial refusing the proposal, and after the CFO signed the execution, with nothing added at the fake
Airwallex, and a rail change's execution refused the same way. B1 and B5: refused with a date after the number, a date
before it, a time in brackets, another number beside it, full-width digits in the document, a long sentence; a
contact added after the request or taken from the document; standing: a date or time alone, a known contact the
invoice prints.

## 8. The two ways out of a hold

22 December 2026. Every invoice the checks hold has two ways out on its page in Purser Cloud
([consoleWays.ts](../../cloud/src/consoleWays.ts)); which one is offered comes from the engine
([holdClear.ts](../../src/lib/holdClear.ts), `InvoiceView.hold`), never from the page.

**"Do not pay this"** (`POST /v1/engine/invoices/{id}/do-not-pay`, the engine's `doNotPay`): a signed-in person who may
handle invoices, with a reason. Final, audited `ap.do_not_pay`, every owner told. No passkey, because it can only stop
money. It is refused (409 `frees_others`) when it would set another supplier's invoice free: that is section 6's
rejection, an owner's with their passkey. Accepted risk: a stolen session can refuse held invoices; the owners are told,
and the supplier sends a new one.

**"I checked it, carry on"** (`POST /v1/engine/invoices/{id}/hold-cleared`, `clear_hold` in
[holdActions.ts](../../cloud/src/holdActions.ts), the engine's `clearInvoiceHold`): a signed-in owner's passkey over the
company, the invoice, their note and one hash: the SHA-256 of the invoice's content (its document's SHA-256 and
everything read from it) and exactly the reasons shown, in the engine's own words. The engine reads both when it issues
the confirmation and again when it is used; the page works the hash out from the list it shows.

- It only ends the hold ([holdClearance.ts](../../src/ap/holdClearance.ts)). The reasons stay on the invoice as notes,
  with one more (`cleared_by_person`), and that note sends the payment to the approver's own signature: it is never paid
  alone, whatever the limit (`codeRequires`). Every gate of the payment itself stands as before: the sanctions list, a
  stale list, the caps, the clone hold, the payee checks, the call-back, the stop of all payments.
- One new reason, or a changed document or reading, makes it void at the next check: every reason is a hold again, and a
  person looks again (`ap.hold_clearance_ended`). An old confirmation never comes back.
- A possible copy of an earlier invoice (the same supplier and total under another number) is answered for that pair, in
  `ap_duplicate_clearances` with who, why and when, and read from both sides: the earlier invoice is not held for it either.
  Another invoice of the same total is another pair. When the cleared invoice changes, the pair is asked again. When a
  person corrects what was read of either one ([correct.ts](../../src/ap/correct.ts)), the clearance ends in that same
  step on both sides, and the other invoice is held and checked again at once.
- What the Checker agent said against an invoice, a hold or its own refusal, ends this way too (24 December 2026,
  [checkerAgent.ts](../../src/ap/checkerAgent.ts) `standingWords`). Claude's own later answer adds a reason. It takes one
  away in two cases only, by what started the question (`asked_by` on the decision's row): the CFO's approval has just put
  the supplier on file and Claude is asked because of that, or a document nobody could read was read again and Claude
  answers on its text. An answer that an incoming mail or bill asked for never ends a reason, also not after such a change,
  so nothing a supplier sends can ask it away. In Purser Cloud nobody asks Claude when a supplier is added: there the
  reason stands until an owner's passkey ends it.
  - A person's correction ends no reason: it asks nobody. A refusal becomes a hold then, which an owner's passkey can end.
  - A reason that ended by Claude's later answer stays on the invoice as a note (`checker_word_ended`: what was said, and
    after which change it ended) and in the audit log (`ap.checker_word_ended`). While Claude has something else against
    the invoice, also the same worry in other words, the note says so and never that it is over. Such an invoice is never
    paid alone ([pay.ts](../../src/ap/pay.ts) `payAlone`), and the note stands among the warnings where its payment is
    signed, in both languages ([host.ts](../../src/engine/host.ts) `proposal`).
- Deny by default. It is offered only where every reason is on the list of what looking can answer (`CLEARABLE_HOLDS`), at
  level review, or is the Checker agent's own refusal; a block of code's own checks is never cleared. It never clears:
  - a changed bank account, possible fraud (the BIC of plainly another bank too), or a change of bank or a doubtful bank
    code for a supplier not on file: the call-back;
  - another supplier's invoice with the same number and total: section 6;
  - an earlier invoice with the same number, written differently (the rule of `clearPossibleDuplicate`), a duplicate, or
    a document that cannot be paid as it is: only "Do not pay this";
  - a bill the supplier says it collects by direct debit (`debit`): the release below;
  - an amount over the company's cap for one payment (`over_cap`), or anything while payments are stopped (`stopped`);
  - an invoice whose payment went out before.
- What a person corrected or typed (`corrected`, [correct.ts](../../src/ap/correct.ts)) can be cleared like this. The page
  shows each field as it was read and as it is now beside the document, read out of the very words the passkey signs; an
  account is shown by its last four characters, and the signed content holds it whole. Another correction ends the
  clearing, also one that puts the same value back, and so does one character changed after the reasons were shown. The
  payment then always takes the CFO's signature: its terms name the corrected fields (`document_corrected`), and code
  refuses to approve or pay such terms alone, whichever agent, task mandate or batch brings them (`correctedStop`).
- A typed account that was blocked stays blocked while it is the one to be paid, whatever supplier's name, currency or
  other field is typed around it, also on a photo nobody could read or where no account was read: every earlier version
  with that account is checked again. Typing the account on file ends it. The first account a document asked for keeps
  its own hold whatever is typed. A hold for another account than the one on file, or for another holder
  printed, that arises on that first account only after a correction stays too, until the supplier is again the one first
  read; a supplier's own name typed wrong and then right does not count. A sort code with a number and the IBAN of the
  same account are one account.
- A corrected document whose text no longer opens is not checked on an empty text: it stays held as it was.
- Whether an invoice can be corrected, and what makes it so again, is one answer of the server (`correctionState`): a signed
  payment that has not left is cancelled first, a new supplier before the CFO is rejected first. A payment that still
  waits for its signature has no such step: rejecting it closes the invoice.
- An invoice already before the CFO when the one it was compared with is corrected stays as it is being signed. When that
  request ends without a payment, it is checked again before it can be ready.
- A sandbox company's invoice with a real bank account stays blocked whatever is cleared. Until 22 December a second check
  of such an invoice dropped that block; it is now carried over every check.

**A bill the supplier collects itself** (`POST /v1/engine/invoices/{id}/release-debit`, `release_debit`, the engine's
`releaseDebit`): not paying it is the way out. An owner may still say, with a reason, that the company pays it itself:
their passkey over the company, the invoice, the reason and the latest notice shown. It ends that hold only, also on an
invoice that waits for its signature; a signature from before is closed and asked again. Where the words stand on another
copy of the bill (blocked as a duplicate, or marked "Do not pay this"), the release is made on that copy, which stays as
it is; nothing pays the bill before that, and the clerk's "Do not pay this" on the copy, which takes no passkey, ends no
hold. Another mail that says the
supplier collects makes an open confirmation void and holds a released bill again. Never by a key or an agent, nor while
payments are stopped; audited (`ap.words_released`) and every owner is told. How such a bill is recognised:
[payment-controls.md](payment-controls.md#a-bill-the-supplier-collects-itself).

Tests: [hold-ways-out.test.ts](../../test/hold-ways-out.test.ts),
[clear-corrected.test.ts](../../test/clear-corrected.test.ts) and
[cloud-debit-release.test.ts](../../test/cloud-debit-release.test.ts), the refusals first.

## 9. A bill paid outside Purser

Since 24 December 2026. A signed-in person closes a bill that was paid by card, by direct debit or from the company's own
bank ([paidElsewhere.ts](../../src/ap/paidElsewhere.ts)). It reads `paid_elsewhere`, never paid by Purser; it stays in the
books and in the way of a later copy; and `outsideRefusal` ([paidOutside.ts](../../src/policy/paidOutside.ts)) refuses any
payment of the same bill, whatever filed it, when code would approve it and again when a signed one would run. It cannot
be closed this way once a payment of it is filed, signed, under way or made, nor while it looks like a copy of another bill.
One exception since 1 January 2027 (`stoppedForGood`): a bill that stands stopped as one that may have been paid, once nothing of it runs and its
signed time is over, or it was never signed. Its payout keeps its row and its request id, is still looked up, and is still told.
Opening it again takes a reason, and from then on its payment needs the CFO's passkey whatever the amount (finding
`opened_again`).

A sandbox company's own invoice, held for its real account, gets an answer ([ownInvoice.ts](../../cloud/src/ownInvoice.ts)):
"pay this one at your own bank" only when the whole account is the one the company imported for that supplier and no other
finding stands. The answer is words: no code that files, signs or pays reads it or that list.
Such a bill is compared with the company's other bills by what their own checks say of them, closed, paid and blocked ones
included ([checkerCore.ts](../../src/ap/checkerCore.ts) `ownAccount`), and every other invoice is checked as before. Each
check keeps a hash of what the bill was compared with ([ownBills.ts](../../src/ap/ownBills.ts)); when another bill comes in,
or one is closed, opened again, corrected or rejected, the engine checks it again by code alone. A bill whose last check was
not made against the bills of now says so, and never that it is to be paid.

Tests, refusals first: [paid-elsewhere.test.ts](../../test/paid-elsewhere.test.ts),
[cloud-paid-elsewhere.test.ts](../../test/cloud-paid-elsewhere.test.ts), [own-invoice.test.ts](../../test/own-invoice.test.ts)
and [own-invoice-twins.test.ts](../../test/own-invoice-twins.test.ts).

## 10. What is paid by itself

Since 1 January 2027 a rule that the CFO signed can have the small invoices of a known supplier paid by themselves when they come
by mail ([payment-controls.md](payment-controls.md#5-paid-by-itself-by-a-rule-the-cfo-signed)). Every defence on this page stays in
front of it, and any one of them that says a word, also a warning, keeps the invoice waiting: what a person may weigh, the rule
does not. It also asks what no other payment asks: that this very address sent an invoice of this supplier, for this account,
that was paid before.

## What is not done

- **VoP is wired in the runner's payables flow** (round 7) on Airwallex's account verification, but not run against a
  live answer, and not yet in Purser Cloud's engine (its payouts do not read `payee.vop`). Supplier payments to a
  payout beneficiary outside the `beneficiaries` table are not asked (they hold, as before, with VoP on).
- **For a new supplier, the verification sentence is matched against the reading only**: a number printed on its first
  bill and in none of its reading, findings or scan transcription is not seen by section 7. The call-back's contact check
  does see it, and asks where else it was found. A document filed before 22 December 2026 has no printed numbers kept. A scan nobody could read
  (no text and no transcription, since 24 December) counts as one that may print any number: a number put on file after
  it came is refused until an owner says where else they found it, and that person stays on record.
- **Where a number was found is a person's word.** Purser records it and shows it; it does not look it up.
- **A confirmed call-back is not yet required at the payee change's proposal**: a denial now stops the change (section
  7), and the free-text step refuses the document's own contacts, but with no call-back recorded the change can still
  be proposed; the payments to the account stay held until one is confirmed. The runner has no screen for the
  task; Purser Cloud's console has one (above).
- **Purser Cloud has no route for a payee change** (only a new supplier from an invoice, which includes a rail change),
  so the call-back is exercised there on new payees; a changed account recorded in the engine is held and listed the
  same way. The other controls here are, as before, on the runner's ledger.
- **The anomaly model is fitted on demand** (`fitAndActivate`); no job refits it, and its history uses today's limit to
  pay alone for every past payment. The company's time zone is a fitting option (`utcOffsetMinutes`), not read from
  its settings.
- **No real-ledger figures** for the model: only the synthetic ones above.
