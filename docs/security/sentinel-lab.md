# Sentinel's laboratory

**MADE-UP firms, made-up attacks.** Everything on this page comes from a generator with a fixed seed. No figure here
says how the guard does in a real company, and none may be quoted as if it did. No real supplier, person or account
number is in it.

[Sentinel Guard](sentinel-guard.md) looks every few minutes, may stop something or tell somebody, and never approves or
pays. The laboratory asks three things of it: what does it see, how much money still goes out, and how often does it cry
wolf? It also holds a new part, the **pattern watch**, which remembers a company's own payments. That part is built and
tested, and **not yet switched on**: see [how to plug it in](#how-to-plug-it-in).

## What came out

It was measured twice. After the [first record](../evidence/sentinel-lab-first.json) we changed the rules, for the reason
under [the rule](#the-rule-for-joining-them). Firms that were looked at once cannot judge a second time, so the
[new record](../evidence/sentinel-lab.json) is about other firms, from another seed, opened once after the rules were
fixed: 664 held-out firms, a year each, 2,656 attacks of 15 kinds.

| | First record: the guard alone | First record: with the watch | New record: the guard alone | New record: **with the watch, today's ledger** | New record: with it, once the ledger says who typed a bill in |
|---|---|---|---|---|---|
| False alarms per firm per month (at most 1 was the aim) | 1.07 | 0.85 | 1.17 | **0.96** | 1.01 |
| of which something honest was stopped | 0.66 | 0.07 | 0.76 | **0.28** | 0.31 |
| Firms with more than one false alarm a month | 37.1% | 24.5% | 39.3% | **35.4%** | 38.6% |
| Attacks somebody is told about | 39.5% | 77.3% | 39.3% | **80.5%** | 85.7% |
| Attacks where something is stopped | 26.3% | 50.9% | 26.7% | **56.4%** | 61.8% |
| Of the attackers' money, still paid when only stops count | 72.7% | 50.9% | 78.0% | **49.2%** | 45.7% |
| Still paid when a person who is told acts within a day | 63.7% | 30.2% | 67.0% | **30.8%** | 28.0% |

The bold column is what to expect of this laboratory if the watch is plugged in now. Two of its signs ask who typed a
bill in, and the ledger does not record that yet.

"The guard alone" is `src/guard/detectors.ts` with the SHA-256 in the record, reading the rows it is given today. Those
rows do not say who is paid.

**The two records differ in three ways**, so read the columns in pairs. The firms are others. The rules are others. And two
things in the laboratory were made more like the world: a person lifts an agent's pause at noon the next working day (it used
to stay paused for ever, which made the guard alone look better than it is), and an inflated bill now stands in place of
the supplier's own bill instead of beside it. The joined guard's alarms are now also counted as messages: two findings in
one pass are one message to the owners.

## The rule for joining them

**Of no kind of attack may more money be paid with the watch than without it.** The first join broke that at one kind.
Two causes: the laboratory never let a paused agent go, and the older detectors' findings always gave way to the watch. Now such a finding gives way only when the watch has
seen that very payment and finds it ordinary: a supplier that is new to the company, with nothing odd about it. In every
other case both stand. A supplier who seems to have no other customer is now also stopped, once, when there is one more
sign.

`test/sentinel-join.test.ts` asks the rule for each kind of attack, on tuning firms. In the record it is counted over all of
them. **It holds on the firms we tuned on, and not quite on the others**: broken at 0 of 15 kinds on the tuning firms, and at 1 of 15 on the held-out firms (1 of 15 once the ledger says who typed a
bill in). If nobody ever lifted a pause, it would be broken at 2 of 15: a paused agent pays nothing at all, honest bills
included, and the watch pauses it less often. Where it breaks on the
held-out firms the difference is small, and we changed nothing after seeing it: that would be tuning on the test. The
price of the rule is more noise than in the first record.

## What is not good

- **Many attacks are told, not stopped.** With the watch on, 80.5% are told and 56.4% are stopped. If nobody reads
  the message, 49.2% of the money still goes.
- **The older detectors, told who is paid, would let 35.8% be paid.** Their price is 1.75 false alarms per firm per month,
  and 1.34 honest things stopped. We chose quiet, so that a stop is believed.
- **The aim is about the average, not every firm.** 35.4% of the firms get more than one false alarm in a month; the
  worst gets 3.6.
- **In messier firms it is noisier.** With twice the disorder the watch alone gives 1.51 false alarms a month, against
  0.68.
- **It is weaker at some patterns.** Of the 15 kinds, the watch, told who typed a bill in, tells 7 at least 95% of the
  time, 4 between 80 and 95%, 3 between 50 and 80%, and 1 less than half of the time.
- **We cannot prove that an attacker who knows the rules always loses.** In our own trials, which are not in
  the record, one in a hurry gained little, but one with patience could still come out ahead. Which way is with the
  maintainers and not on this page ([SECURITY.md](../../SECURITY.md)). Against patience we built the monthly look.

## The monthly look at suppliers

Some frauds look like an ordinary supplier in every single payment. A person who knows the company can still see them.
`supplierLook` (`src/guard/watch/look.ts`) makes a list for that person, once a month: at most ten rows, the most money
first, one plain sentence each, in Dutch and in English.

- **New** in the last three months: who added it, and all it was paid.
- **Known, and over 25% up** on the same three months last year.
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

**In the laboratory**, if an owner really looks on the first of every month: 91.3% of the attacks had their supplier on the
list, 83.7% where it would not have been without the attack, half of those within 18.3 days of the first payment. This is **on
the list, not caught**: nobody measured whether a person sees it, and by then money has gone. An honest firm gets 5.61 rows
a month on average, although its owner answers "I know them" to every one. That is a real burden, and a list that is always long is soon not read.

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
held-out firms it saw 77.9%, against 84.9% for the plain points (both before repeats are left out). So the points stay: they can be read and checked
by hand.

## How to plug it in

The guard keeps its playbook, its cap and its powers; the watch only adds findings of kinds it already knows
(`src/guard/watch/port.ts`).

```ts
const ledger = ledgerFacts(db, now);   // src/policy/watchFacts.ts, reads only
const findings = join(runDetectors(events, now), watchSeen(tenant, ledger, now));
```

- `src/guard/` may import only a short list of files, so that it can never reach what pays or approves
  (`test/sentinel-guard.test.ts`). So the caller reads the ledger and hands the facts in; the guard does not.
- A **stop** becomes a high finding: the payment is held, and a payee that is new or on a new account is frozen. A
  **tell** becomes a medium finding: the owners are told and an incident opens. Neither can approve, pay or lift anything.
- With the watch on, the detectors' own findings about a new payee and a changed account give way to it, and those about
  an odd amount only for a payment it finds ordinary; critical ones never do. When the ledger cannot be read, pass `null`; when a late row of it could not be read, `whole`
  is false. Then nothing gives way.
- In Purser Cloud the facts of a company come from its own engine's ledger. Recoveries, keys and alert targets are in
  the Cloud's security log and must be added as `control` facts.

## Run it again

```sh
npm run sentinel:lab              # about ten minutes; writes the record
npm run sentinel:lab -- --check   # fails when the record is not what the code gives now
```

No network, no model, no key. When `src/guard/detectors.ts` changes, run it again: the guard's columns are about the
file whose SHA-256 the record carries, and `test/sentinel-join.test.ts` asks the rule of the new one.
