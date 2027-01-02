<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Payment controls: secure time, a second channel, payee cooling-off, and paid by itself

**Three controls at the execution guard, each against an attack that a valid passkey signature does not stop: a clock set back, a page that showed other terms, and a fraudster's new bank account.**

[Secure time](#1-secure-time-roughtime) · [Second channel](#2-a-second-channel-for-large-payments) · [Payee cooling-off](#3-new-payee-cooling-off) · [Where the time is measured](#where-the-time-is-measured) · [Paid by itself](#5-paid-by-itself-by-a-rule-the-cfo-signed) · [A bill the supplier collects](#a-bill-the-supplier-collects-itself) · [Policy keys](#policy-keys) · [Residual risks](#residual-risks)

</div>

The first three sit in the same place: `beginExecution` in [`src/policy/approvals.ts`](../../src/policy/approvals.ts), the
execution guard every executor calls before money moves, after the hash, the signature and the window are checked
again (CLAUDE.md, invariants 1 and 2). None of them approves anything; each can only refuse. Each is a CFO policy key
(changed through a policy change; switching one off or weakening it loosens the policy and needs the CFO's Face ID,
[`paymentControlLoosens`](../../src/policy/paymentControlsRule.ts)). Test money only: the tests use fake Roughtime
servers and the Airwallex fake; nothing here was run against a live server or a live bank.

```mermaid
flowchart LR
  A["Approved payment<br/>(CFO's passkey over the terms hash)"] --> G{"beginExecution"}
  G -->|"expiry on max(local, verified floor)"| T["1. Secure time"]
  G -->|"at or above the threshold"| S["2. Second channel:<br/>second device or second approver<br/>over the same hash + fresh nonce"]
  G -->|"payee account new or changed"| C["3. Cooling-off:<br/>wait, micro-verification,<br/>CFO's signed change"]
  T & S & C -->|"all hold"| P["Transfer"]
  T & S & C -.->|"any refuses"| R["Nothing moves"]
```

| Control | Threat it stops | Enforced in | Refusal tests |
|---|---|---|---|
| Secure time | A clock set back revives an expired approval; a clock set forward ends a cancel window or a cooling-off early | [`secureTimes`](../../src/time/secureClock.ts), [`secureTimeRefusal`](../../src/time/secureClock.ts), [`verifyResponse`](../../src/time/roughtime.ts), [`decide`](../../src/time/roughtime.ts) | [secure-clock.test.ts](../../test/secure-clock.test.ts), [roughtime.test.ts](../../test/roughtime.test.ts) |
| Second channel | A swapped page gets the CFO's passkey to sign other terms than the ones shown; one device in an attacker's hands | [`secondChannelRefusal`](../../src/policy/secondChannel.ts), [`confirmSecondChannel`](../../src/policy/secondChannel.ts) | [second-channel.test.ts](../../test/second-channel.test.ts) |
| Payee cooling-off | Invoice fraud by a "change of bank details": the first large payment to the fraudster's account | [`coolingRefusal`](../../src/policy/payeeCooling.ts), [`startCooling`](../../src/policy/payeeCooling.ts), [`confirmMicroVerification`](../../src/policy/payeeCooling.ts) | [payee-cooling.test.ts](../../test/payee-cooling.test.ts) |

## 1. Secure time (Roughtime)

**What it stops.** Every window Purser enforces compares a moment with "now": a proposal's expiry, the cancel window,
the payee cooling-off, a second-channel challenge. "Now" was the machine's clock, and whoever holds the machine can set
it back and make an expired approval valid again, or set it forward and end a wait early.

**What it does.** A Roughtime client ([`src/time/roughtime.ts`](../../src/time/roughtime.ts)) after RFC 10049
(October 2026), the published form of draft-ietf-ntp-roughtime (last draft: -15, 17 December 2025):

- Each request carries a 32-byte nonce and names the server's pinned key (SRV = H(0xff ‖ key)). A response is valid
  only when the delegation is signed by the pinned long-term Ed25519 key, the signed response by the delegated key,
  MIDP lies inside the delegation's window, and the Merkle path (PATH, INDX) leads from the hash of our own request
  packet to ROOT (RFC 10049 5.4). So it was made after we asked, by the server we pinned.
- A measurement asks at least three servers of three different operators, in sequence, and the sequence twice; every
  nonce after the first is H(previous response ‖ rand), so the responses are chained (8.2). Every pair must keep causal
  order; a break is a malfeasance report in the RFC's format (8.4.1), recorded as `time.malfeasance`.
- The verdict is the largest set of operators whose intervals agree within a tolerance (10 s), carried forward with the
  monotonic clock; it must be a quorum (a majority of the operators asked, at least two). A lying server is outvoted;
  without a quorum there is no time (`time.no_quorum`), and nothing changes.
- The pinned servers ([`roughtimeServers.ts`](../../src/time/roughtimeServers.ts)): Cloudflare, int08h, Netnod
  (roughtime.se) and txryan, the IETF-Roughtime servers in Cloudflare's published ecosystem list. A key changes only by
  a reviewed commit.
- The result is a time with its uncertainty (`lo`, `hi`) and a proof bundle (every request and response, the verdict)
  that [`verifyProofBundle`](../../src/time/roughtime.ts) checks again offline. The bundle's SHA-256 is in the
  hash-chained audit row `time.verified`.

At the guard ([`secureClock.ts`](../../src/time/secureClock.ts)):

| Question | Time used | So |
|---|---|---|
| Has it expired? (a proposal, a challenge) | the later of the local clock and the verified floor | a clock set back revives nothing |
| Is the wait over? (cancel window, cooling-off) | the earlier of the local clock and the verified ceiling, while a measurement is fresh | a clock set forward ends nothing early |

The floor of every verified measurement is stored (`secure_time_readings`) and survives a restart: true time only moves
forward, so an old floor is still a floor. The ceiling is only carried with this process's monotonic clock and never
read back from the database. With `time.secure_required` on, nothing begins unless this process holds a measurement
younger than `time.secure_max_age_seconds` that a quorum agreed on: no quorum, no payment. A policy change that only
tightens (the emergency stop, a pause, a lower limit) still runs without one, as it does on a broken audit chain, and so
does switching secure time off when the CFO approves it with the passkey; any other loosening waits for a quorum
(`secureTimeExempt` in [`src/policy/approvals.ts`](../../src/policy/approvals.ts)). Audit timestamps: a row
stamped before a verified floor recorded earlier in the chain is listed by `auditTimeAnomalies`.

**RFC detail worth knowing.** The RFC's prose spells the signature context strings "Roughtime v1 …"; its own Appendix B
responses, and the deployed servers, sign "RoughTime v1 …". The client uses the wire's bytes; the test verifies the
Appendix B responses with them and shows the prose spelling does not verify.

**Refusal tests.** [roughtime.test.ts](../../test/roughtime.test.ts): the RFC's Appendix B responses verify, their
chain holds and the quorum outvotes the server a day ahead; one changed byte, another key or another request is
refused; with fake servers a liar is outvoted, a bad signature and another nonce count as no answer, no quorum gives no
time, fewer than three operators is refused, a bundle with an unpinned key or a broken chain is refused.
[secure-clock.test.ts](../../test/secure-clock.test.ts): a clock set back cannot revive an expired approval (at the
guard, at `decide`, in `expireDue`, and after a restart); a clock set forward cannot end the cancel window; with
`time.secure_required` on, no measurement or no quorum refuses and a quorum lets it run; without a quorum the emergency
stop, a pause and switching secure time off on the passkey still run, while a payment, a resume, any other loosening and
switching it off without a passkey are refused; Purser Cloud's engine refuses to switch it on.

### Where the time is measured

Roughtime is UDP first. **Cloudflare Workers cannot send UDP**, so Purser Cloud's engine cannot measure the way the
runner does. What is in place:

- **The runner** measures over UDP (falling back to TCP, as RFC 10049 5 allows) before it hands an approved proposal to
  the executor, when the policy requires it ([`src/cli/relay.ts`](../../src/cli/relay.ts), the runner's `secureTime`
  hook in [`src/relay/runner.ts`](../../src/relay/runner.ts)).
- **A Worker** can only use TCP: [`socketTransport`](../../src/time/roughtimeTransport.ts) takes `connect` from
  `cloudflare:sockets`. RFC 10049 says servers SHOULD answer over TCP, but the published list names UDP addresses
  only, and no TCP answer from the pinned servers has been seen: this path is written, not exercised, and not wired into
  the engine.
- **A bundle measured elsewhere** (the runner, the notary) can be recorded in any ledger with
  [`recordProofBundle`](../../src/time/secureClock.ts), which verifies it again against the pinned keys first. It
  gives a floor only.

So in Purser Cloud the floor applies whenever a bundle was recorded, and `time.secure_required` stays off until a TCP
measurement from a Worker is seen to work: switched on there today it would refuse every payment (fail closed), so the
engine refuses the change that would switch it on, with the reason (`markSecureTimeUnavailable`, checked in
`checkChanges` of [`src/executors/policyChange.ts`](../../src/executors/policyChange.ts)). Not
measured live here either: this build's sandbox has no UDP and no TCP route to the servers.

## 2. A second channel for large payments

**Built and tested, not connected.** No page or command registers a second device or takes the second confirmation yet, so
since 1 January 2027 a change that switches this on, or lowers its amount, is refused with that reason
([`neverCompleted`](../../src/policy/paymentControlsRule.ts), asked by `checkChanges` of
[`policyChange.ts`](../../src/executors/policyChange.ts); [self-pay-rule.test.ts](../../test/self-pay-rule.test.ts)). Who has it
on keeps it, and may raise it or switch it off. The guard below still holds every payment it covers.

**What it stops.** The passkey proves the CFO's device signed the exact terms; it does not prove the CFO saw them.
A relay or Cloudflare account that serves a swapped script can show one payment and get the signature for another
([security.md, accepted risks](../security.md#accepted-risks-and-what-is-out-of-scope)). Above a per-company
threshold, the guard now asks for a second confirmation over a channel that page does not control.

**What it does** ([`src/policy/secondChannel.ts`](../../src/policy/secondChannel.ts)), with
`approval.second_channel_eur` set (at or above it; a payment with no euro value counts as above; a batch by its sum):

- **(a) A second device.** A person registers the device's own passkey credential and its Web Push subscription
  ([`registerSecondDevice`](../../src/policy/secondChannel.ts); never a credential that approves payments, sealed like
  a passkey when a seal key is set), only in an enrolment window: a person asks for one
  (`requestSecondDeviceWindow`), the CFO's active, sealed passkey opens it by signing
  `SHA-256("purser/second-device/open/v1" ‖ nonce)` (`openSecondDeviceWindow`), and the new device signs
  `SHA-256("purser/second-device/enrol/v1" ‖ a second nonce)` with the very key it registers. One device per window, for
  the person whose passkey opened it, within 15 minutes on the secure clock; no raw public key is ever taken alone. Purser issues a fresh 32-byte nonce for the approved proposal and pushes a notice
  signed with Purser's Ed25519 notice key: amount, payee, account's last four, the terms hash and the nonce, as the
  device checks with the pinned key ([`signNotice`](../../src/policy/secondChannel.ts), sent with the relay's Web Push,
  [`worker/src/webPush.ts`](../../worker/src/webPush.ts)). The CFO confirms on that device with a second passkey
  assertion. The native app is the same flow later.
- **(b) A second approver** (four eyes, where the company has one): another person's own enrolled passkey confirms the
  same challenge. Never a person the approval names, never a credential that signed it.
- **What is signed** (scheme v1): `SHA-256("purser/confirm/v1" ‖ terms_sha256 ‖ nonce)`, under its own tag, so no
  approval or sign-in assertion is a confirmation and no confirmation an approval. The nonce is used once and lives 15
  minutes on the secure clock.
- **At the guard** ([`secondChannelRefusal`](../../src/policy/secondChannel.ts)) the stored assertion is verified again
  against the challenge recomputed from the current terms hash and its nonce, with the key as registered, and the rules
  again (another credential, another person, the key still active). Without one, the payment waits (not recorded as a
  block): it runs once confirmed, or expires.

**Refusal tests** ([second-channel.test.ts](../../test/second-channel.test.ts)): no confirmation; a replay (the same
assertion again, or an old assertion for a new nonce); the approving credential confirming (same device), or
registered as a second device; the approver as their own second person; another proposal's confirmation moved onto
this one; an expired challenge; a device revoked before the payment began; an agent registering a device. A notice
changed in transit does not verify. Enrolment: no window, a window nobody opened, a raw key with no signature; a window
opened by a stranger's authenticator, a revoked or unsealed passkey, or a passkey signing another challenge; a device
signing with another key or the open challenge, another person's device; a window used twice, or expired.

## 3. New-payee cooling-off

**What it stops.** Invoice fraud's classic way in is a letter announcing new bank details. The change already needs a
person's out-of-band verification and the CFO's approval (E3, [`payeeChange.ts`](../../src/policy/payeeChange.ts));
this adds what banks do after a change: no large payment to the new account at once.

**What it does** ([`src/policy/payeeCooling.ts`](../../src/policy/payeeCooling.ts)):

- **A waiting period.** When Purser makes an account a payee's (a bank-detail change applied, or a new payee added,
  [`startCooling`](../../src/policy/payeeCooling.ts) in the same transaction), the account cools off for
  `payee.cooling_hours`. Until then no payment above `payee.cooling_small_eur` (default 0.00) goes to it, on the secure
  clock's waiting time. The period recorded at the change and the policy's now: the longer counts, so lowering the
  policy shortens nothing already started.
- **Micro-verification** (optional, `payee.micro_verify`; built and tested, not connected: nothing sends the cent or takes
  its code yet, so switching it on is refused since 1 January 2027, as the second channel is): one cent to the new account with a code in its reference,
  sent with a request id derived from the company's key, the row written SUBMITTING before the bank is called and only
  exactly that payment adopted after a lost answer (invariant 3). The payee reads the code on their statement and tells
  it back on a contact the company already had; a person enters it. Five wrong codes lock the account until a new
  change. The code and its stored check come from a key derived with HKDF from the company's key and, on a runner with
  one, the enrolment seal key held outside the ledger; the check is an HMAC, never a plain SHA-256 of a 30-bit code
  that a database reader could reverse. Nothing is sent, and the rail is not called, while a hold stands (the emergency
  stop, the treasury agent stopped or paused, the payee blocked, a canary account behind it: `payee.micro_held`).
  Modelled in the Airwallex fake (`statementOf`).
- **The CFO's own confirmation of the change**, showing the old account beside the new one: the `payee_change` terms
  (old `…last4`, the new IBAN, who verified it and how; four eyes at any amount) and
  [`accountChangeView`](../../src/policy/payeeCooling.ts). At the guard, the change behind a cooling account must have
  run, be this vendor's change to this very account, hash to what was approved, and stand on signatures that verify.
- **Nobody shortens it.** There is no call that ends a cooling-off early; the code's confirmation takes a person (actor
  `human`), a code that matches, and input parsed with zod. An agent, a tool or a model is refused and recorded
  (`payee.cooling_refused`). Everything is in the ledger (`payee_cooling`), so a restart forgets nothing.

**Refusal tests** ([payee-cooling.test.ts](../../test/payee-cooling.test.ts)): a payment to a changed account inside
the window (recorded as a block); the window after a restart; the policy lowered afterwards; a clock set forward; a
change whose approved terms were edited; micro-verification not done, started or confirmed by an agent, a model or an
outside agent, text that is no code, a wrong code, five wrong codes, the right code read with another seal key; no
micro payment while the emergency stop, a pause or a blocked payee stands; and no second micro payment after a lost
answer.

## 4. Where payouts may go (corridors)

P13-024. The CFO can limit supplier payouts to banks in named countries, to named currencies and to named rails (`LOCAL`
or `SWIFT`), as policy ([`corridorRule.ts`](../../src/policy/corridorRule.ts)). Empty is no limit, as before. Purser
checks it twice:
- when a payment is planned (`proposeSupplierPayment`, `proposeInvoicePayment`, `proposeBankFilePayment`): a corridor
  outside the policy is escalated or refused, and nothing is quoted or filed;
- again at execution, before any call that moves money (`holdReason` in both executors), so a policy narrowed after
  the CFO approved a payment holds that payment too.

It covers all three routes: supplier payouts, euro invoice payments and SEPA bank files. Each is checked at planning and
again before filing or paying. The bank's country is the one on file for a supplier payout. For a euro invoice and a
SEPA file, the IBAN's country (where the money lands) and the BIC's (ISO 9362, letters 5 and 6) must both be allowed.
Terms from before the rail was named count as SWIFT. A stored value that cannot be read refuses every payout until the
CFO sets it again, and moving away from such a value needs the passkey. **Not covered:** Purser Cloud's own engine
(`cloud/src/engine/livePayout.ts`, the sandbox payout) does not read these runner policy keys yet. Narrowing a list
tightens. Widening it, clearing it, or a value that cannot be read loosens, and needs the CFO's passkey like every
loosening.

Tests: [`payout-corridor.test.ts`](../../test/payout-corridor.test.ts) (the rule and what loosens it),
[`payouts-plan-refusals.test.ts`](../../test/payouts-plan-refusals.test.ts) (the plan),
[`supplier-payment-holds.test.ts`](../../test/supplier-payment-holds.test.ts) and
[`euroBill.test.ts`](../../test/euroBill.test.ts) (the execution, with nothing sent to Airwallex).

## 5. Paid by itself, by a rule the CFO signed

Since 1 January 2027. An invoice that came in by mail can be paid with nobody pressing "Pay". **Off by default.** The CFO
switches it on with the passkey over one sentence, which is the whole rule and exactly what is signed:

> EUR 250.00 each, 5 a day, EUR 1000.00 a day

**It goes round nothing.** It calls the same [`propose`](../../src/engine/host.ts) as the "Pay" button, with everything that
one asks; the payment is made by code only where code would have paid it alone for a person too
(`payAlone` in [`pay.ts`](../../src/ap/pay.ts), not changed), and the execution guard is not changed. So
[`selfPayRefusal`](../../src/engine/selfPay.ts) and [`afterFiled`](../../cloud/src/selfPayRun.ts) can only say no more often.
What cannot be read is a no.

```mermaid
flowchart LR
  M["Mail filed, one new invoice"] --> C{"afterFiled<br/>stop, guard, pilot,<br/>same bill, the day"}
  C --> E{"selfPay in the engine<br/>rule, sender, supplier,<br/>checks, limits, the day"}
  E --> P["propose, as Pay does,<br/>and payAlone"]
  P -->|"code says pay"| B["Paid once.<br/>The page says by which rule"]
  C & E & P -.->|"any doubt"| W["It waits.<br/>The page says why, in one sentence"]
```

| It is not paid by itself when | Enforced in | Test |
|---|---|---|
| the rule is off, was written into the ledger by hand, stands on a signature that does not verify, or the key that signed it was stopped | [`selfPayInForce`](../../src/policy/selfPayInForce.ts) | [self-pay-rule.test.ts](../../test/self-pay-rule.test.ts) |
| somebody without the CFO's passkey made the rule less strict; stricter, and off, hold at once | [`selfPayLoosens`](../../src/policy/selfPayRule.ts), `changeSecuritySettings` in [securitySettings.ts](../../src/policy/securitySettings.ts) | the same |
| an agent or a model asked for the rule | `proposePolicyChange` in [policyChange.ts](../../src/executors/policyChange.ts) | the same |
| the engine was put back from a backup that holds another rule than the one kept outside it | [`keptSelfPay`](../../cloud/src/engine/selfPayKept.ts) | [self-pay.test.ts](../../test/self-pay.test.ts) |
| the mail server did not show who sent it, or the mail brought another invoice or another file | `cameByMail` in [selfPay.ts](../../src/engine/selfPay.ts), `afterFiled` | the same |
| the mail was handed on by a mailbox at the sender's own mail service or domain: what passed speaks for the service, for a forged mail too | `onlyHandedOn` in [mailAuth.ts](../../src/lib/mailAuth.ts), which holds the invoice for a person | [mail-redirected.test.ts](../../test/mail-redirected.test.ts), [cloud-mailbox.test.ts](../../test/cloud-mailbox.test.ts) |
| the From line is not plainly one address, or the address is the company's own: a member's, or at the company's domain | [`senderAddressOf`](../../src/lib/mailAuth.ts), `whoseMail` in [selfPayRun.ts](../../cloud/src/selfPayRun.ts) | [mail-new-senders.test.ts](../../test/mail-new-senders.test.ts), [self-pay-strict.test.ts](../../test/self-pay-strict.test.ts) |
| the bill, its file's name, or the subject or words of its mail say that another bill is replaced, corrected or cancelled; in seven languages, and not every way to say it | `refusal`, by the words in [replacesWords.ts](../../src/lib/replacesWords.ts) | [replaces-words.test.ts](../../test/replaces-words.test.ts), [self-pay-strict.test.ts](../../test/self-pay-strict.test.ts) |
| no mail domain of the company's own is known: no member at one, no identity check, and none named in the signed rule. In a sandbox company too | `whoseMail`, `ownMail` in [selfPayRun.ts](../../cloud/src/selfPayRun.ts) | [self-pay-strict.test.ts](../../test/self-pay-strict.test.ts) |
| it did not come by the mail's own way in: a mail somebody saved and handed in is none, whatever it says of itself | `refusal` in [selfPay.ts](../../src/engine/selfPay.ts) | [self-pay-strict.test.ts](../../test/self-pay-strict.test.ts) |
| the mail came before the rule was signed, or more than an hour ago, however late it is filed | `refusal` | the same |
| this address never mailed an invoice of this very supplier and account that was paid, its sender shown | `cameByMail` | the same |
| the supplier is not on file with exactly this account, waits for its call-back or cooling-off, or is frozen | `onFile` in [selfPay.ts](../../src/engine/selfPay.ts), `mayPay` in [host.ts](../../src/engine/host.ts) | the same |
| a check left any word on it, also a warning; it was read from a picture | `selfPayRefusal` | the same |
| it is a credit note, a reminder, in another currency, waiting, in a batch, paid | `selfPayRefusal` | the same |
| it may be another invoice's bill, its supplier corrected it, or the bank's statement may show it paid | `asked` in [selfPayRun.ts](../../cloud/src/selfPayRun.ts), `selfPayAsk` in [host.ts](../../src/engine/host.ts) | [self-pay-sandbox.test.ts](../../test/self-pay-sandbox.test.ts) |
| only a model says it: that it is an invoice, whose it is, its number, its days, its currency, its amounts or its account. Purser's own rules, without any model, have to read each of them the same, whoever's model read it; the account is compared with the supplier's on file as well. A model's reading is still what is filed, and a person can pay it | [`notByCode`](../../src/ap/ownReading.ts), kept when it is filed, `readByCodeToo` in `refusal`. Within a limit to pay alone, whoever does not say that a person pressed Pay is held to the same, the runner's autopilot too (`pressed` in [pay.ts](../../src/ap/pay.ts)). Only the button that says it pays sends that word, in the console and the demo; a page that files by itself does not ([pay-press-pages.test.ts](../../test/pay-press-pages.test.ts)) | [self-pay-own-reading.test.ts](../../test/self-pay-own-reading.test.ts), [ap-autopilot.test.ts](../../test/ap-autopilot.test.ts) |
| it is one cent above the rule, or above the CFO's own signed limit to pay without a signature | `selfPayRefusal` | [self-pay.test.ts](../../test/self-pay.test.ts) |
| the day's number or sum is used, also by two at once; a day is the one in Amsterdam | `selfPayRefusal` with [`startSelfPay`](../../src/engine/selfPay.ts), and the row in `self_pay_runs` | the same |
| payments are stopped, an agent is paused, Sentinel Guard asks for a person, a pilot is over, or Purser stands still | `selfPayRefusal`, `asked` | both |
| it was tried before: the same mail twice, a stop half way, an engine that did not answer, the same document under another number | `startSelfPay`, the row in `self_pay_runs`, `resumeHold` in [host.ts](../../src/engine/host.ts) | [self-pay.test.ts](../../test/self-pay.test.ts), [self-pay-strict.test.ts](../../test/self-pay-strict.test.ts) |
| code would not pay it alone: an unusual amount, the company's caps, sanctions, the agents | `payAlone`, `approveWithinLimit`, as for a person | the same |

- **One try.** An invoice is tried once in its life. A stop half way leaves it waiting; no night job, restart or later mail
  takes it up. One that code approved and that was cut off before it began is not resumed either: it runs out, and a person pays.
  Who started it is written in the transaction that approves it, and while it may still pay it keeps its place in the day.
- **Its place in the day is taken last.** Everything else is asked first, so what a stranger mails takes nobody's place.
- **After this was built, each supplier is known from its next mail on.** Mail filed before has no time of its own, so it proves
  nothing: the first bill that comes by mail is paid by a person, and the one after it can be paid by itself.
- **Only one door.** [`selfPayRun.ts`](../../cloud/src/selfPayRun.ts) is the only caller, after a mail was filed. No route, key,
  agent, tool or chat starts it; a test reads the source.
- **A sandbox company** pays by it also what Purser made itself, by Purser's own record and the document's hash, and then under
  the practice limit where its CFO never decided about a limit. That record is worth nothing in any other company.
- **What it is not against.** A supplier's own mailbox in other hands can send an invoice for the supplier's own account on file:
  the amounts of the rule are the bound. A fixed monthly amount is held as a possible copy within 45 days, as always, so it
  waits. An invoice from Outlook waits too, until the sender check there is shown to be right. A mailbox outside the company that
  forwards for it, such as an accountant's, is not known to be the company's: it counts as the sender it is, so once a bill from
  there was paid, the next one of that same supplier and account can be paid by itself. Who wants none of those to be keeps the rule off.
- **Mail services it does not know.** Which services are for everybody is a list ([freeMail.ts](../../src/compliance/freeMail.ts)). Between two addresses at one that is
  missing there, a mail that was handed on without a mark on the envelope is taken for a company's own, and its service's signature for the sender's. The same goes for two mailboxes in a row where the first one was at
  the sender's service and left neither a mark on the envelope nor its name in the mail: only the last one shows.
- **What always waits, though it is honest.** A supplier whose name in the From line has brackets, and a mail with a digital
  signature (S/MIME, PGP), which is another file in it. The invoice's own page says so.

## A bill the supplier collects itself

Phone, energy, lease and insurance bills are often taken from the company's account by direct debit. Paying such a bill
as well pays it twice. Since 22 December 2026 it is **held for a person, never rejected and never paid**, with the words
"Your supplier collects this itself. Do not pay it." No policy key switches this off.

- **What is read** ([`directDebit.ts`](../../src/policy/directDebit.ts)): the bill's page, a scan's transcription and the
  mail it came with, in English, Dutch, German and French; and the payment means code of an e-invoice (UBL or
  CII), read itself or beside the PDF in the same mail: 49 or 59. A line that only offers it ("you can also pay by direct
  debit", "if you pay by direct debit") does not hold.
- **Where it holds** ([`debitHold.ts`](../../src/policy/debitHold.ts)): the Checker's finding `direct_debit`, asked again
  when the bill is filed for payment, when code would approve it within a limit, when the CFO approves, and at the
  execution guard. It holds the bill, not one copy of it: a payment from a bank file, or of another invoice with the same
  supplier and number, is refused there too, also when the copy that says it is blocked as a duplicate or was marked
  "Do not pay this". That mark takes no passkey, so it never frees a payment; a corrected bill under the same number
  waits for the release as well. A notice that comes in a later mail with the same PDF holds a bill that was ready, or already signed; after the
  payment went out it is recorded (`ap.direct_debit_after_payment`) and nothing else changes.
- **What the text can do.** Only make the check stricter. A fraudster who writes "will be collected" gets a bill held.
- **The way through.** A person releases it with a note, as for other words on a bill (`releaseFlaggedWords`); an agent
  cannot. In Purser Cloud it is an owner's, with their passkey, on the invoice's page
  ([fraud-defense.md](fraud-defense.md#8-the-two-ways-out-of-a-hold)). After that the CFO signs, also within a limit. A
  signature from before the release is closed first, the first of two as well, on every payment of that bill. Where another
  copy says it, the page of the bill to pay names that copy and links to it, and the release is made there. A release covers the notices that came
  before it: each mail or e-invoice that says so is an audit row (`ap.direct_debit_notice`), and one that comes later
  holds the bill again. The same mail read again is not a new notice.

**False holds, measured** over the 2,133 invoice and mail texts committed in this repository's test sets: 1 text held,
and it is a direct debit bill; none held wrongly ([`direct-debit.test.ts`](../../test/direct-debit.test.ts)). Those sets
hold few phone, energy and insurance bills, so a real inbox may differ.

**Not covered.** A mail without the bill attached is not matched to a bill. From an Outlook mailbox the whole
message is read; when Microsoft does not give it, its first 255 characters are. A bill that was
filed for payment before 22 December 2026 is not read again for the words on its own page: its approver reads it. A
notice that comes later by mail holds it, as any other. A CII e-invoice is not filed as a bill itself, and a PDF with the
e-invoice inside it (ZUGFeRD, Factur-X) is refused by the malware scan as a PDF with an embedded file: neither is paid.
Refusals first: [`direct-debit-hold.test.ts`](../../test/direct-debit-hold.test.ts).

## Policy keys

| Key | Default | Tighten | Loosen (Face ID) |
|---|---|---|---|
| `payout.countries` | empty (any) | set, or fewer countries | more, or empty |
| `payout.currencies` | empty (any) | set, or fewer currencies | more, or empty |
| `payout.methods` | empty (both) | `LOCAL` or `SWIFT` alone | both, or empty |
| `time.secure_required` | off | `on` | off |
| `time.secure_max_age_seconds` | 600 | shorter | longer |
| `approval.second_channel_eur` | off (empty) | set, or lower | off, or higher |
| `payee.cooling_hours` | 0 (off) | longer | shorter, off |
| `payee.cooling_small_eur` | 0.00 | lower | higher |
| `payee.micro_verify` | off | `on` (refused: not connected) | off |
| `ap.self_pay` | off (empty) | a lower amount or number, off | on, any number higher, or another own mail domain |

All off by default, like the cancel window on the runner, so a company that has not chosen them pays as before.
Recommended for a real company: `payee.cooling_hours` 72, and `time.secure_required` on on the runner; `payee.micro_verify` and
`approval.second_channel_eur` once they can be completed. None is yet among Purser Cloud's defaults
([`companyDefaults.ts`](../../src/policy/companyDefaults.ts)); that is the owner's decision.

## Residual risks

- **Secure time trusts the pinned servers as a group.** A quorum of them lying together, or their operators' keys
  taken, gives a wrong time; the RFC's answer is more servers and malfeasance reports, which are recorded but not sent
  anywhere yet. The floor cannot be pushed into the future by fewer than a quorum.
- **Secure time in Purser Cloud** is a floor from recorded bundles only, until a TCP measurement from a Worker works
  (above).
- **Wiring not done here.** The notary's and witness's timestamps, the passkey ceremony windows and the console's
  approval flow are other modules; they can call `secureTimes` and `refreshSecureTime`, and do not yet.
- **A second channel is as independent as its device.** A person holding both the CFO's phone and the second device
  unlocked confirms both. Registering a second device takes a person and a window the CFO's passkey opened; its
  enrolment ceremony on the device is the passkey ceremony's, not new code here, and no route calls it yet. The Web Push send and the notice's signature are tested with a fake sender.
- **Cooling-off covers accounts Purser itself added or changed.** An account written into the ledger file directly has
  no cooling record (the database file is already outside every layer of Purser's own code: see
  [zero-trust.md](../zero-trust.md#open-risks)). A payee paid only through the MCP approval firewall names no
  beneficiary and is not covered.
