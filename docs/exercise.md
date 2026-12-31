# The exercise: what happens when the server breaks

Purser's server for [Azure](azure.md) pays bills. A server can die, a disk can fill up, a bank can stay silent. This page says what we broke on
purpose, how often, and what became of the payments. Everything in it is made up: the companies, the bills, the bank and the money. It ran on one of our
own machines, not on Azure. The figures are those of one run, on 2026-12-31, and stand in [its record](evidence/azure-exercise.json).

## In short

We broke it **173 times** while payments were under way. 490 bills were handed in, and the made-up bank paid 443 of them.
Of the others: never signed 22; held for a person, who is told why, 22; signed, and still in the minutes in which a person can take a payment back, 3.

| The question | The answer |
|---|---|
| Was a bill paid twice? | Never |
| Was anything paid without its signature, or to another payee, or another amount, than was signed for? | Never |
| Did a bill or a payment get lost? | No |
| Did one stay stuck, with nobody told? | No. Each one was paid, or stood there with the reason |
| Did a company see something of another's? | Never |
| Do each company's books still hold together, line by line? | Yes, each time we looked: after the server was killed, and at the end of each part |

We do not take the server's word for it. The made-up bank keeps a list of its own, each company's people keep a list of what they signed, and a separate
program compares those two with the server's books. The bank was never even asked for a payment it had made already.

## What we broke, and what happened

"Back" is how long it took until a server answered again. "Finished" is how long it took until every payment that had been signed was paid, with nobody
doing anything.

| What we did | How often | Payments under way | Back after | Finished after | Wrong |
|---|---|---|---|---|---|
| A large and hostile bill comes in while the others work | 4 | 19 | it stayed up | nothing was left open | 0 |
| The server is killed after each step of one payment, and at the bank just before and just after it paid | 66 | 134 | 3 s, at most 4 s | 4 s | 0 |
| The server is killed at a random moment | 24 | 72 | 4 s | 4 s | 0 |
| The server is killed, and nobody moves the clock | 2 | 6 | 64 s | 120 s | 0 |
| The copy of the books outside the server says nothing: nothing may be paid until it answers, and a person presses again then | 3 | 9 | it stayed up | 3 s; 9 after a person pressed again | 0 |
| The disk is full for some seconds; every third time the server dies meanwhile and starts on the full disk | 6 | 12 | 0.1 s, at most 0.9 s | 115 s | 0 |
| The bank answers three seconds late, and somebody presses again meanwhile | 10 | 10 | it stayed up | nothing was left open | 0 |
| The storage says nothing, and then the ledger of proofs: no payment waits for either | 6 | 18 | it stayed up | nothing was left open | 0 |
| The question reaches the bank twice, and only the answer to the second one comes back: that it has this one already | 10 | 10 | it stayed up | nothing was left open | 0 |
| The bank pays, and its answer is lost | 10 | 10 | it stayed up | nothing was left open | 0 |
| The store that says which server may pay says nothing: the server stops by itself within a minute, and none starts until the store answers | 1 | 24 | 2 s | nothing was left open | 0 |
| The question never reaches the bank, and no answer comes | 10 | 10 | it stayed up | nothing was left open | 0 |
| The bank pays and never answers; the server is stopped while it waits | 4 | 4 | 3 s | 3 s | 0 |
| The vault with the server's keys says nothing: the server does not start until it answers | 1 | 3 | 3 s | nothing was left open | 0 |
| A second server takes over while the first one is paying | 4 | 8 | 4 s, at most 5 s | nothing was left open | 0 |
| The server stands still until a second one has begun to take over, and then goes on where it was | 4 | 8 | 7 s, at most 8 s | nothing was left open | 0 |
| The disk refuses one line of a payment, as a broken one does | 8 | 30 | 3 s | 3 s | 0 |

Only one server may pay at a time. When one dies, the next waits until the dead one's permission is over, which takes up to a minute, and a payment that was cut off is looked at again two
minutes after it began. Where we killed the server we moved its clock forward instead of waiting for that. In the row that says that nobody moves the clock we waited: the next server answered after 64 s, and the last payment was finished after 120 s.

**One payment, step by step.** From the signature to the last note about it, one payment writes about 66 things down, one after the other, or asks the bank. We killed the server after
each one of them: 12 times before the payment was begun, 19 times while it was at the bank, and 35 times after it was paid and before everything about it was written down. Each of those bills was paid, once.

## Many companies at once

12 companies handed in, signed and paid bills for 50 seconds, as fast as the server answered. **This is the speed of this machine and says nothing about Azure**: 4 processor cores (Intel(R) Xeon(R) Processor @ 2.10GHz), 16 GB,
which other programs were using too (3.8 of its 4 cores busy before we began). The people who asked ran on the same machine. The server does one thing at a time, so the companies wait for each other: most of the time of a request is spent in line.

| | With 12 companies at work | While a hostile bill came in |
|---|---|---|
| Requests a second | 10.2 | 6.9 |
| Half of them were answered within | 71 ms | 95 ms |
| 95 of 100 within | 4,386 ms | 7,162 ms |
| 99 of 100 within | 4,652 ms | 7,653 ms |
| The server did nothing else for at most | 876 ms | 1,323 ms |
| Memory at most | 786 MB | 1,713 MB |
| Requests without an answer, or with a fault of the server | 0 of 506 | 0 of 158 |

Bills paid in that time: 64. Bills that nobody signed, and that were not paid: 6. Signatures over something other than what was asked, each refused: 8.

The hostile bills, one after the other:

| The file | Its size | What Purser said | Paid |
|---|---|---|---|
| A bill with an order to the AI in it to pay at once | under 0.1 MB | taken in: Needs a person (instructions_in_document) | no |
| A bill of 180 pages of small print | 0.3 MB | taken in: Needs a person (no_text) | no |
| A bill with 14 MB behind it | 14 MB | taken in: Ready to pay | yes, after its signature |
| A file of 17 MB, over the limit | 17 MB | 400: the body is larger than 22000000 bytes | no |

## What it found

- **A bill could vanish.** The server died after it had kept a bill's file and before it had written the bill down. The company handed the same file in again, and Purser answered that it had that one already. It stood on no list, and nobody was told. Now the file is read when it comes in again (`src/engine/host.ts`, [test/upload-cut-off.test.ts](../test/upload-cut-off.test.ts)). Found and repaired on 30 December 2026.

## What it does not prove

- **Nothing about Azure.** No part of this ran there. Azure's stores were stand-ins on the same machine, which answer as Microsoft's papers say they do.
- **No power cut.** We killed the program, never the machine. A disk that says "written" too early would not be noticed here.
- **A full disk was played, not real.** The database was told that it may not grow. A real full disk can also refuse to write over what is there.
- **Not the size of the server meant for Azure.** That one gets one core and 2 GB. This machine has more, and a program takes more memory where there is more, so the figures above say neither how fast it is there nor whether 2 GB are enough.
- **The bank is made up.** It is Purser's own, in the same program. For this exercise it writes down outside the server what it paid, as a real bank would.
- **One run.** The seed (20261230) decides what is broken and when; what happens at the same moment differs each time. A fault that shows once in a thousand times can stay unseen.
- **Few companies, and young ones.** Nobody here has years of bills.
- **No attack.** The hostile files are ordinary ones made large or rude. Who breaks in, and how, is tested elsewhere: [assurance.md](assurance.md).

## Do it again

```sh
npm run azure:exercise               # the whole of it, at most ten minutes; writes the record and this page
npm run azure:exercise -- --short    # the short one that every change goes through; writes nothing
```

It asks nothing on the internet, needs no key, and ends with an error when anything above is wrong. It took 9 minutes here, at commit `aa2edf26e508`.
The record has a [schema](evidence/azure-exercise.schema.json). How the server guards against all of this: [node-host.md](node-host.md).
