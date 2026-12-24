# Sentinel's laboratory

**MADE-UP firms, made-up attacks.** Everything on this page comes from a generator with a fixed seed. No figure here
says how the guard does in a real company, and none may be quoted as if it did. No real supplier, person or account
number is in it.

[Sentinel Guard](sentinel-guard.md) looks every few minutes, may stop something or tell somebody, and never approves or
pays. The laboratory asks three things of it: what does it see, how much money still goes out, and how often does it cry
wolf? It also holds a new part, the **pattern watch**, which remembers a company's own payments. That part is built and
tested, and **not yet switched on**: see [how to plug it in](#how-to-plug-it-in).

## What came out

699 firms the rules were never tuned on, a year each, 2,796 attacks of 15 kinds. The record:
[sentinel-lab.json](../evidence/sentinel-lab.json).

| On the held-out firms | The guard as measured here | With the pattern watch, on today's ledger | With it, once the ledger says who typed a bill in |
|---|---|---|---|
| False alarms per firm per month (at most 1 was the aim) | 1.07 | **0.85** | 0.89 |
| of which something honest was stopped | 0.66 | **0.07** | 0.07 |
| Firms with more than one false alarm a month | 37.1% | **24.5%** | 27.9% |
| Attacks somebody is told about | 39.5% | **77.3%** | 83.9% |
| Attacks where something is stopped | 26.3% | **50.9%** | 51.3% |
| Of the attackers' money, still paid when only stops count | 72.7% | **50.9%** | 49.8% |
| Still paid when a person who is told acts within a day | 63.7% | **30.2%** | 27.5% |

The middle column is what to expect of this laboratory if the watch is plugged in now. Two of its signs ask who typed a
bill in, and the ledger does not record that yet.

"The guard as measured here" is `src/guard/detectors.ts` with the SHA-256 in the record, reading the rows it is given
today. Those rows do not say who is paid.

## What is not good

- **Half of the attacks are told, not stopped.** Stopping more would stop more honest bills. If nobody reads the
  message, half of the money still goes.
- **The older detectors, told who is paid, would stop more money**: 30.7% still paid, against 50.9%. The price is 1.65
  false alarms per firm per month, and 1.23 honest things stopped. We chose quiet, so that a stop is believed.
- **At one kind of attack the two together stop less than the older detectors alone**, because their finding gives way to
  the watch, which mostly tells there. Whoever plugs it in should settle that first.
- **The aim holds on average, not for every firm.** About a quarter of the firms get more than one false alarm in a
  month; the worst gets 3.
- **In messier firms it does not hold.** With twice the disorder the watch alone gives 1.49 false alarms a month.
- **It is weaker at some patterns.** Of the 15 kinds, the watch, told who typed a bill in, tells 6 at least 95% of the
  time, 5 between 80 and 95%, 3 between 50 and 80%, and 1 less than half of the time.
- **We cannot prove that an attacker who knows the rules always loses.** In our own trials, which are not in
  the record, one in a hurry gained little, but one with patience could still come out ahead. Which way, and what we
  advise against it, is with the maintainers and not on this page ([SECURITY.md](../../SECURITY.md)).

## How it was measured

- **The firms.** 1,400: bakeries, builders, web shops, agencies, care homes, wholesalers and holdings of three companies.
  Two years each: rent, energy that is dear in winter, credit notes, large one-off buys, new suppliers, accounts that
  honestly change, people who leave, work at night, holidays, month ends. The first year is there to learn from, the
  second is measured.
- **Tuned on one half, reported on the other.** A hash of the firm's name decides which half. The rules were fixed before
  the held-out half was opened, and not changed since. Both halves come from the same generator, so this shows the rules
  are not fitted to particular firms; it cannot show that the generator is like the world.
- **The worst is assumed.** The person who must sign is fooled and signs the next working day, and the call-back, the
  bank's payee check and the Checker all let the attack through. The figures are Sentinel's alone; Purser's other checks
  come before it.
- **An alarm counts once** per finding, and as false when it is not about the attack.

## The pattern watch

`src/guard/watch/` reads facts, not text: a supplier is a key, an account a fingerprint, an invoice number letters and
digits. An IBAN or a sentence is refused. It knows only what came before each payment.

It has 26 signs, for example an account this supplier never used, a name that reads like another supplier's, or a bill
that was already paid under a number written a little differently. Each has whole points and one plain sentence. At 3
points somebody is told. At 5 points the payment is held too, but only when a sign about *who* is paid, or *what was paid
already*, is among them: an odd amount or hour alone never stops anything. A message reads like this:

> flour-mill is paid on an account it never used before; the account is in another country (LT).

**A small model did not win.** We fitted a logistic regression on the same signs, on the tuning firms. The bar, set
before looking, was 3 points more attacks seen at the same number of false alarms. On the held-out firms it saw 79.8%,
against 85.4% for the plain points (both before repeats are left out). So the points stay: they can be read and checked
by hand.

## How to plug it in

The guard keeps its playbook, its cap and its powers; the watch only adds findings of kinds it already knows
(`src/guard/watch/port.ts`).

```ts
const { facts, whole } = ledgerFacts(db, now);   // src/policy/watchFacts.ts, reads only
const findings = join(runDetectors(events, now), watchFindings(tenant, facts, now), whole);
```

- `src/guard/` may import only a short list of files, so that it can never reach what pays or approves
  (`test/sentinel-guard.test.ts`). So the caller reads the ledger and hands the facts in; the guard does not.
- A **stop** becomes a high finding: the payment is held, and a payee that is new or on a new account is frozen. A
  **tell** becomes a medium finding: the owners are told and an incident opens. Neither can approve, pay or lift anything.
- With the watch on, the detectors' own findings about a new payee, a changed account and an odd amount give way to it,
  unless they are critical. When the ledger cannot be read, pass `null`; when a late row of it could not be read, `whole`
  is false. Then nothing gives way.
- In Purser Cloud the facts of a company come from its own engine's ledger. Recoveries, keys and alert targets are in
  the Cloud's security log and must be added as `control` facts.

## Run it again

```sh
npm run sentinel:lab              # about four minutes; writes the record
npm run sentinel:lab -- --check   # fails when the record is not what the code gives now
```

No network, no model, no key. When `src/guard/detectors.ts` changes, run it again: the first column is about the file
whose SHA-256 the record carries.
