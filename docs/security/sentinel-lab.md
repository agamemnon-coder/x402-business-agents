# Sentinel's laboratory

**MADE-UP firms, made-up attacks.** Everything on this page comes from a generator with a fixed seed. No figure here
says how the guard does in a real company, and none may be quoted as if it did. No real supplier, person or account
number is in it.

[Sentinel Guard](sentinel-guard.md) looks every few minutes, may stop something or tell somebody, and never approves or
pays. The laboratory asks three things of it: what does it see, how much money still goes out, and how often does it cry
wolf? It also holds a new part, the **pattern watch**, which remembers a company's own payments. That part is built and
tested, and **not yet switched on**: see [how to plug it in](#how-to-plug-it-in).

## What came out

It was measured three times, each time after the rules were changed, and each time on firms nobody had looked at: firms that were
opened once cannot judge a second time. The [first](../evidence/sentinel-lab-first.json) and the
[second record](../evidence/sentinel-lab-second.json) are kept as they were. The [third](../evidence/sentinel-lab.json) is about
687 held-out firms, a year each, 2,748 attacks of 15 kinds, opened once after its rules were committed.

| | First: the guard alone | First: with the watch | Second: the guard alone | Second: with the watch | Third: the guard alone | Third: **with the watch, today's ledger** | Third: with it, once the ledger says who typed a bill in |
|---|---|---|---|---|---|---|---|
| Messages about nothing wrong, per firm per month | 1.07 | 0.85 | 1.17 | 0.96 | 1.10 | **1.15** | 1.19 |
| Times something honest was stopped, per firm per month | 0.66 | 0.07 | 0.76 | 0.28 | 0.69 | **0.78** | 0.80 |
| Firms with more than one such message a month | 37.1% | 24.5% | 39.3% | 35.4% | 37.4% | **51.2%** | 54.3% |
| Attacks somebody is told about | 39.5% | 77.3% | 39.3% | 80.5% | 37.9% | **78.7%** | 83.8% |
| Attacks where something is stopped | 26.3% | 50.9% | 26.7% | 56.4% | 25.0% | **59.9%** | 62.7% |
| Of the attackers' money, still paid when only stops count | 72.7% | 50.9% | 78.0% | 49.2% | 77.7% | **44.3%** | 40.0% |
| The same, if a paused agent was never let go | not measured | not measured | 74.4% | 48.1% | 74.7% | **42.5%** | 39.1% |
| Still paid when a person who is told acts within a day | 63.7% | 30.2% | 67.0% | 30.8% | 66.2% | **27.1%** | 23.7% |

The bold column is what to expect of this laboratory if the watch is plugged in now. Two of its signs ask who typed a
bill in, and the ledger does not record that yet. "The guard alone" is `src/guard/detectors.ts` with the SHA-256 in the
record, reading the rows it is given today. Those rows do not say who is paid.

**Read the columns in pairs.** The firms and the rules differ between the records. Since the second record a person lifts an
agent's pause at noon the next working day (in the first it stayed paused for ever), and an inflated bill stands in place of the
supplier's own bill instead of beside it.

## The rule: nothing gets weaker

**Every stop of today's guard stays a stop.** The watch adds its own, and takes none away. The first way of joining them let
older findings give way to the watch, and the second still did for ordinary payments. Both let a little more be paid at one
kind of attack. Now nothing gives way (`src/guard/watch/port.ts`):

- **The plan.** The older detectors' own plan is carried out whole. The watch's plan stands beside it.
- **The hourly cap.** The watch has its own cap (10 an hour), so however much it adds, it pushes out no stop of the others.
- **An undo.** What a person undoes of the watch's does not answer the older detectors.

`test/sentinel-beside.test.ts` proves this from the code: over thousands of plans drawn at random, and pass after pass against the
guard itself, with people lifting things in between. It holds for the same events: what a company does next because something was
stopped is outside the proof. One thing can come later than today, and is not lost: after a person lifts a hold of the watch, the older
detectors' own hold may use a place in a later hour's cap, and push another of theirs to the hour after. `test/sentinel-join.test.ts` asks the laboratory
too, for each kind of attack and case by case: never more paid than today, whether a paused agent is let go the next
working day or never. It is broken at 0 of 15 kinds, under both assumptions, on the tuning firms and on the held-out firms.

**Only the message may become calm.** Where the watch saw every payment of an older finding and found each ordinary (a
supplier new to the company, with nothing much odd about it), the stop stands and the owners get no message, but one line on the page:

> Purser paused the agent. It looks ordinary. Let it go on.

Letting it go on takes the passkey, as today. A critical finding always sends a message. So does anything the watch
did not see, could not judge or could not read. A supplier whose bank account changed is never calm.
Every finding of the watch is told apart, so none takes the place of an older one: at most one in a pass and three an hour, so a
flood of them leaves room for a critical message. Of the older detectors' findings the owners hear the most serious one they do not
know yet, one at a time and a few an hour; a critical one always goes.

**What still stands the next working morning is told after all**, in one message about all of it, once, at 07:00 UTC:

> Purser stopped this and it still stands: agent payer. You had no message about it yet. Until you let it go on, nothing of it is paid.

That message is about no finding, so it can never support a stop.

## How long honest payments wait

| Per honest firm, today's ledger | The guard alone | With the watch |
|---|---|---|
| Pauses of an agent per month | 0.65 | 0.65 |
| of which told by no message, only on the page | 0.00 | 0.49 |
| Honest payments that leave later for a stop | 4.2% | 4.3% |
| Half of those wait at most | 4.3 hours | 4.2 hours |
| Honest payments that never leave, if nobody ever lifts a pause | 73.2% | 73.2% |

The hours assume that a person lifts every stop at noon the next working day. **A calm pause makes that less certain**: nobody
gets a message, and until somebody opens the page the agent pays nothing. Whoever plugs this in should send a message about a calm pause that still
stands the next morning.

## What is not good

- **Many attacks are told, not stopped.** With the watch on, 78.7% are told and 59.9% are stopped. If nobody reads
  the message, 44.3% of the money still goes.
- **It is not quiet.** The aim was at most one message about nothing wrong per firm per month. Calm lines take away most of what the watch
  adds, not all. It is 1.15, against 1.10 for the guard
  alone. 51.2% of the firms get more than one, and the worst gets 3.8. Honest things are stopped as often as today, and a little more.
- **A calm line can be about a real attack.** Then the stop still holds, but fewer people hear of it. At 2 of the 15 kinds that costs
  something: if everybody who gets a message acted on it within a day, more would be paid there than today. The stops alone never
  let more be paid.
- **The older detectors, told who is paid, would let 36.2% be paid.** Their price is 1.67 messages about nothing wrong per firm per
  month, and 1.26 honest things stopped.
- **In messier firms it is noisier.** With twice the disorder the watch alone gives 1.51 a month, against
  0.68.
- **It is weaker at some patterns.** Of the 15 kinds, the watch, told who typed a bill in, tells 7 at least 95% of the
  time, 3 between 80 and 95%, 3 between 50 and 80%, and 2 less than half of the time.
- **We cannot prove that an attacker who knows the rules always loses.** In our own trials, which are not in
  the record, one in a hurry gained little, but one with patience could still come out ahead. Which way is with the
  maintainers and not on this page ([SECURITY.md](../../SECURITY.md)). Against patience we built the monthly look.

## The monthly look at suppliers

Some frauds look like an ordinary supplier in every single payment. A person who knows the company can still see them.
`supplierLook` (`src/guard/watch/look.ts`) makes a list for that person, once a month: at most four rows, the most money
first, one plain sentence each, in Dutch and in English.

- **New** in the last three months: who added it, and all it was paid. Not below 0.2% of what the company paid in those months.
- **Known, and over 50% up** on the same three months last year, when that rise is at least 1% of all that was paid.
- **More bills than before, each under the limit.**
- **Only one person ever touches it**: did two different steps for it (put it on file, typed its bills in, signed), and nobody else did any.

> Kade Advies is new since 12 October (added by Anna) and was already paid EUR 1,234 on 2 bills.

A company with less than a year of history reads that Purser cannot compare with last year yet, never an empty
percentage. What the ledger does not say, the list says it does not know.

There are two answers (`src/policy/supplierLook.ts`), and neither can pay or loosen anything:

- **"I know them"** records who said so, by id, and until when: a year. The row stays off until then, unless there is
  another reason or far more money. No check, limit or hold changes. Where other people work too, the only person
  behind a supplier cannot clear it, as far as the ledger says who that is.
- **"Look into this"** freezes that payee, so the next payment to it waits for a person with the passkey.

**In the laboratory**, if an owner really looks on the first of every month: 76.2% of the attacks had their supplier on the
list, 72.6% where it would not have been without the attack, half of those within 20.6 days of the first payment. This is **on
the list, not caught**: nobody measured whether a person sees it, and by then money has gone.

An honest firm gets 2.94 rows a month on average, although its owner answers "I know them" to every one. In the second record the
line stood at 25%, with ten rows. It gave 5.61 rows a month, and had 83.7% of the attacks on the list because of the attack. A
list that is always long is soon not read, so we gave up some of them for a shorter one. What does not fit is counted under it.
Once the ledger says who typed a bill in, one more reason to list a supplier comes in, and it is 3.35 rows.

A new supplier is listed in its first months. If it then starts to get far more, it comes back only when there is a year to compare with.

## How it was measured

- **The firms.** 1,400: bakeries, builders, web shops, agencies, care homes, wholesalers and holdings of three companies.
  Two years each: rent, energy that is dear in winter, credit notes, large one-off buys, new suppliers, accounts that
  honestly change, people who leave, work at night, holidays, month ends. The first year is there to learn from, the
  second is measured.
- **Tuned on one half, reported on the other.** A hash of the firm's name decides which half. The rules of each
  record were fixed before its held-out half was opened, and changed only on tuning firms of the first seed. Both halves come from the same generator, so this shows the rules
  are not fitted to particular firms; it cannot show that the generator is like the world.
- **The worst is assumed.** The person who must sign is fooled and signs the next working day, and the call-back, the
  bank's payee check and the Checker all let the attack through. The figures are Sentinel's alone; Purser's other checks
  come before it.
- **A paused agent** is let go by a person at noon the next working day.
- **An alarm counts once** per finding, and as false when it is not about the attack.

## The pattern watch

`src/guard/watch/` reads facts, not text: a supplier is a key, an account a fingerprint, an invoice number letters and
digits. An IBAN or a sentence is refused. It knows only what came before each payment.

It has 26 signs, for example an account this supplier never used, a name that reads like another supplier's, or a bill
that was already paid under a number written a little differently. Each has whole points and one plain sentence. At 3
points somebody is told. At 5 points the payment is held too, but only when a sign about *who* is paid, or *what was paid
already*, is among them: an odd amount or hour alone never stops anything. A supplier with no other customer is held once from 3 points. A message reads like this:

> flour-mill is paid on an account it never used before; the account is in another country (LT).

**A small model did not win.** We fitted a logistic regression on the same signs, on the tuning firms. The bar, set
before looking, was 3 points more attacks seen at the same number of false alarms. On the new
held-out firms it saw 77.4%, against 84.2% for the plain points (both before repeats are left out). So the points stay: they can be read and checked
by hand.

## How to plug it in

The guard keeps its playbook, its cap and its powers; the watch only adds findings of kinds it already knows
(`src/guard/watch/port.ts`).

```ts
const ledger = ledgerFacts(db, now), seen = watchSeen(tenant, ledger, now);   // src/policy/watchFacts.ts, reads only
const detected = runDetectors(events, now).filter((f) => f.tenant === tenant && !f.synthetic);
const recent = await port.recent(tenant, daysBefore(now, BESIDE_DAYS));       // 14 days: a stop of before a long weekend too
const fresh = (planned, records, findings) => freshActions(planned, records, findings, events, now).fresh;   // src/guard/guard.ts
const { run, capped, calm, own } = passBeside({ tenant, detected, seen, recent, fresh, now });
// events: of this company only. calm is for the page. own: what the messages of its own in run are about.
```

- Visit a company with a finding of the watch too, also when the detectors found nothing. And one with a stop that stands, also after
  days without any event: else nobody hears in the morning.
- The gate right before each action, `supportFor`, gets the findings of both together, and `own`; without those the messages of its own are refused. The alarm pause and the proposed
  emergency stop come from the detectors' findings alone, as today.
- `src/guard/` may import only a short list of files, so that it can never reach what pays or approves
  (`test/sentinel-guard.test.ts`). So the caller reads the ledger and hands the facts in; the guard does not.
- A **stop** becomes a high finding: the payment is held, and a payee that is new or on a new account is frozen. A
  **tell** becomes a medium finding: the owners are told and an incident opens. Neither can approve, pay or lift anything.
- When the ledger cannot be read, pass `null`; when a late row of it could not be read, `whole` is false. Then every
  message goes, as today.
- In Purser Cloud the facts of a company come from its own engine's ledger. Recoveries, keys and alert targets are in
  the Cloud's security log and must be added as `control` facts.

## Run it again

```sh
npm run sentinel:lab              # about ten minutes; writes the record
npm run sentinel:lab -- --check   # fails when the record is not what the code gives now
```

No network, no model, no key. When `src/guard/detectors.ts` changes, run it again: the guard's columns are about the
file whose SHA-256 the record carries, and `test/sentinel-join.test.ts` asks the rule of the new one.
