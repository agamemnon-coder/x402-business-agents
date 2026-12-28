# Stop all payments

A signed-in owner, or whoever may approve payments, stops every payment of the company at once. No signature is needed,
so it works on the first day, before anyone has a signing key. Starting again takes an approval passkey over exactly that
stop. (22 December 2026, [D37](../decisions.md).)

Test money only, as everything in Purser: the Airwallex sandbox and the Alta testnet.

## Three stops, one question

| | The CFO's emergency stop | A person's stop | The alarm pause |
| --- | --- | --- | --- |
| Set by | the CFO, a policy change of `freeze` signed with the passkey | an owner or an approver, with their session | code, on a critical alarm |
| Works | once it is signed | at once | at once |
| Ends | on a signed policy change | on a signed policy change that names this stop | after an hour, or on the owner's passkey |
| Code | `src/policy/emergencyStop.ts` | `src/policy/personStop.ts` | `src/policy/alarmPause.ts` ([alarm-pause.md](alarm-pause.md)) |

Every way money leaves asks one function, `halt()` in `src/policy/rules.ts`, which answers all three. None of them sets,
lifts or reads another.

## What it stops, and what it does not

- **Stopped:** what the agent pays alone, approved payments still in their cancel time, scheduled runs, the bank file and
  its download, card actions that can spend, and every spend of an outside agent.
- **Not called back:** a payment the bank already has. The screen says how many. A bank file made earlier may have been
  uploaded; the screen counts those too, and says to stop them at the bank.
- Lifting pays nothing by itself. What waited goes through every check again, its own expiry first.

## Who may stop, and who may start again

| | Stop | Start again |
| --- | --- | --- |
| Owner | yes | only when the owner may approve (a company with no CFO) |
| CFO | yes | yes, with the passkey |
| Accountant, clerk, viewer | no | no |
| API key, agent, runner | no | no |
| Signed in at Google, Microsoft, GitHub or Apple | no | no |

One stop at a time: stopping while one stands is that same stop, and nobody is told twice.

## Starting again

`POST /v1/engine/payment-stop` with `{ on: false }` files a policy change of `person_stop` to `off`. Its `from` is the
stop's id and time, so the signature covers exactly that stop.

- A session, an API key, a typed hash, an agent or a model lifts nothing (`personStopLiftRefusal`).
- A signature for an earlier stop, or one already used, lifts nothing.
- **No signing key yet:** the answer is `no_approval_key`, and the console leads to making one. The stop changes nothing
  about how a key is made: the same step-up, the same confirmation by a second owner, the same cooling-off.
- **Every key lost:** the existing recovery is the only way, and the stop does not block it. The new key cools off as
  always, and then starts payments again.

## It survives

The stop is a row in the engine's audit log, so a restart keeps it. It is also written to D1 (`payment_stops`), and put
back when an engine opens on a ledger restored to before the stop (`cloud/src/engine/stopsKept.ts`). If D1 cannot be read,
the engine does not open. If D1 cannot be written, the stop stands all the same and is written after the next action.
In an engine that came back with another company key ([runbook.md](../runbook.md#an-engine-that-came-back-with-another-key))
a stop a person sets is written too, in their name and told to every owner, also where another company's stop stood in it already;
which stops it held when it was first refused is noted in its own ledger, so one D1 refused is never taken for one of those. A lift is not written: on the right engine payments stay stopped until they are started there.

**It does not survive a return to a version from before 22 December**: that version does not know this stop, and sends an
approved payment whose waiting time ends. `npm run deploy` never goes back to one. If a person must, the CFO signs the
emergency stop in each stopped company first ([runbook.md](../runbook.md#deploy-added-20-november), step 3).

## The accepted risk

**A stolen session can stop a company's payments. It can never start them.** That costs time, not money. Every owner is
told who stopped, with "Was this not you?" and the way to sign out every other session. The route takes a session only,
and a company that is stopped again and again ends the session, or removes the person.

## Tests

- `test/person-stop.test.ts`: every wrong way to lift it is refused; every asker asks it; a due payment is held; a
  restored ledger stands stopped.
- `test/cloud-person-stop.test.ts`: the same through Purser Cloud's routes, with two companies, no key, lost keys, a
  restart, a restore, and D1 silent.
- `test/browser/console.check.ts` (`engineStop`): the button, the banner on every page, starting again.
