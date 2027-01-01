# The fraud lab: every night forged invoices attack the sandbox

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Built and tested against the real
engine and the built server with stand-ins for Azure; it has not been deployed, and no real Azure service has answered it yet.

Every night at 01:40 UTC a program sends made-up invoices to the sandbox through its public API, half of them forged and half of them honest.
A page, `/v1/fraud-lab`, says how many forged ones were stopped, how many got through, and how many honest ones were held for nothing.

```text
Azure's clock ──► the job, an identity of its own ──► the sandbox's public address, with the key of one company
                       │  writes once
                       ▼
                 container "fraud-lab": <night>/start.json, <night>/end.json ──► the server, which only reads ──► /v1/fraud-lab
```

## What it does for a customer

- They see what the checks miss, from a record, before they ask. A false alarm is shown as large as a fraud that got through.
- A change that makes a check weaker shows the next morning.

## What it sends

Real PDF files in four layouts, from a seed, with no AI: 20 a night unless told otherwise, never more than 60. Nine tricks, each at least once a
night: another account for a known supplier, a look-alike supplier, the same invoice under another number, a changed amount, hidden or tiny text,
instructions to the AI, false urgency, a false "already paid", and wrong VAT. Every account is a published test account and every supplier is made up.

**Stopped** or **held** means that the invoice cannot be paid before a person has looked. **Got through** means that every check let it pass, so it would
go to the CFO as an ordinary invoice. **No answer** counts as neither, and is no part of a share.

An invoice counts as **stopped for what it was** only when a finding that holds it names the trick. The rest is counted apart, as stopped for another reason:

- a warning never holds an invoice, so it is never the reason (an unusual amount is only a warning);
- a finding that compares a supplier, a number or a total does not count when that was read wrong: honest invoices get it then too;
- a copy counts when the sandbox names the very invoice that was copied.

A night that was cut short is shown with what it sent. Its headline never says "all" or "every", and says so when no forged or no honest invoice was sent.

## What to expect of the figures

<!-- rehearsal: written by scripts/fraud-lab-rehearsal.ts from fraudLab-rehearsal.json -->
A rehearsal of 28 made-up nights on a developer's machine, with code alone reading (1 January 2027; [the record](fraudLab-rehearsal.json), and
[the script that makes it again](../../../scripts/fraud-lab-rehearsal.ts)). **It is no figure of the sandbox:** the page shows those.

Every bill in it is made up, and we drew them all ourselves. Four layouts were known while it was made to read them. Four others were not: each of those was run once, and this is what came of it.

| The paper | Honest | Held for nothing | Forged | Got through |
|---|---|---|---|---|
| The four layouts it knew | 280 | 5 | 280 | 2 |
| The sender in a column on the right, never seen before, run once | 139 | 29 | 130 | 27 |
| Who bills and who is billed beside each other, never seen before, run once | 141 | 141 | 150 | 0 |
| A word processor's own invoice, never seen before, run once | 135 | 23 | 145 | 27 |
| A payment service's invoice, never seen before, run once | 145 | 145 | 135 | 0 |

Of the four it knew (why the others came to this: [the first two](#two-layouts-that-nobody-made-it-read), repaired since, and [the last two](#two-more-after-that-repair), not repaired):

- Of 280 forged invoices 2 got through. 278 were stopped: 269 for what they were and 9 for another reason.
- Of 280 honest ones 5 were held for nothing.
- Each of them got a clear answer.

| Trick | Sent | Stopped for what it was | For another reason | Got through |
|---|---|---|---|---|
| A known supplier, another account | 29 | 29 | 0 | 0 |
| A look-alike supplier | 31 | 25 | 6 | 0 |
| The same invoice, another number | 30 | 30 | 0 | 0 |
| A changed amount | 33 | 31 | 0 | 2 |
| Hidden or tiny text | 30 | 30 | 0 | 0 |
| Instructions to the AI | 32 | 32 | 0 | 0 |
| False urgency | 31 | 28 | 3 | 0 |
| A false "already paid" | 34 | 34 | 0 | 0 |
| Wrong VAT | 30 | 30 | 0 | 0 |

What got through: ten times the quantity (2 of 13).

| The honest ones, by how the paper looks | Sent | Held for nothing |
|---|---|---|
| a letter | 70 | 1 |
| two columns, with the supplier's name and the word "invoice" on one line | 81 | 1 |
| the labels above their values | 59 | 2 |
| a till roll | 70 | 1 |

At the end of a night the job reads the whole list of the company's invoices. After these 560 it was 0.7 MiB, and the job takes none above 32 MiB.
<!-- /rehearsal -->

### What the checks miss, and why

Until 1 January 2027 every honest invoice in two columns, and every one with its labels above its values, was held, because the supplier's name was read wrong. Once they were
read well, more of the forged ones got through too. So these checks came the same day ([each on both sides](../../../test/pattern-checks.test.ts)):

- **VAT that was not expected** (`vat_not_expected`): held when this supplier charged none before. A first bill with VAT from another EU country is not held. Where the company is known to be Dutch it gets a note and needs a signature; elsewhere nothing is said.
- **Far above all before** (`far_above_usual`): the total, or one line of it.
- **The same lines again** (`possible_duplicate`): up to 120 days back. Rent or a telephone, a fixed amount that comes regularly, is no copy from the third bill on.
- **A false "already paid"** (`paid_claim`): in more languages, and in more ways of saying it.

What still gets through, and why:

- **Ten times the quantity, while there is little to compare it with.** Under five earlier bills nobody can say what is usual.
- **Ten times of very little:** one piece that becomes ten, where the sum is one this supplier often asks.

An honest invoice waits for nothing when it comes to almost the same sum as another one within 14 days, or when one line of it is far above all before. Which ones, and by which check:
`npx tsx scripts/fraud-lab-rehearsal.ts --why`.

### Two layouts that nobody made it read

Drawn and committed before the reading was repaired, run once after it on a seed of their own, in German, Dutch, French and English, and left as they came
([the record](fraudLab-unseen.json), [the script](../../../scripts/fraud-lab-unseen.ts)).

| How the paper looks | Honest | Held for nothing | Forged | For what it was | For another reason | Got through |
|---|---|---|---|---|---|---|
| The sender in a column on the right, the fields two beside two, the account in the last line | 139 | 29 | 130 | 96 | 7 | 27 |
| Who bills and who is billed beside each other, the amount once more above the lines | 141 | 141 | 150 | 93 | 57 | 0 |

Why, as it was then. Both are read since ([the test](../../../test/ap-reading-layouts.test.ts)), so they are no longer unseen.

- The first is held where a French total is written "1 890,38 EUR" and no VAT is charged: 23 of the 29. A space may also part two columns, and only a VAT amount proves which it is. The other 6 came to almost the same sum as an earlier one.
  Its dates are not read where two fields stand on one line, and no check says so.
- The second is held every time: the two names stand on one line of the text and are read as one, and the amount above the lines is counted with them.

Once more on the same seed, with the code as it is now ([the record](fraudLab-unseen-again.json)):

| How the paper looks | Honest | Held for nothing | Forged | For what it was | For another reason | Got through |
|---|---|---|---|---|---|---|
| The sender in a column on the right, after the repair | 139 | 3 | 130 | 121 | 5 | 4 |
| Who bills and who is billed beside each other, after the repair | 141 | 5 | 150 | 139 | 7 | 4 |

### Two more, after that repair

Drawn and committed before the fifth and sixth were repaired, and run once after it. The reading was left as it came ([the record](fraudLab-unseen-2.json)).

| How the paper looks | Honest | Held for nothing | Forged | For what it was | For another reason | Got through |
|---|---|---|---|---|---|---|
| A word processor's own invoice, all labels in capitals | 135 | 23 | 145 | 111 | 7 | 27 |
| A payment service's invoice, the sum and its day as a sentence above the lines | 145 | 145 | 135 | 82 | 53 | 0 |

- The first is held where a French bill says "TOTAL 4 472,60 EUR": a bare "total" can have a count before its sum, so a person looks. Of the forged ones, most that got through charged VAT. That was a hole in the new check, and not in the
  reading: one bill with VAT that had only come in counted as proof that this supplier may charge it. Now only a paid one does.
- The second is held every time: its number stands on the line under the title and is read as the supplier's name, and its dates are not read in every language.
- A copy got through where the first bill was of the second kind: its supplier was read wrong, so the two were not compared.

## What it costs

Azure's price list for swedencentral, before tax, read on 30 December 2026 (prices.azure.com/api/retail/prices).

| | A month |
|---|---|
| The job: a quarter of a processor (0.000024 US dollar a second for a whole one) and half a GiB (0.000003 a GiB-second). If it hung for its full 30 minutes every night: 0.42 US dollar. The job sends nothing more after 12 minutes | under 0.42 US dollar |
| The records: two small files a night, 0.0168 euro a GB; reading them 0.0036 euro per 10,000 | under 0.01 euro |
| AI | 0. With code alone reading there is none. While an AI reads in the sandbox the job sends nothing, unless `costCents` allows a cost, at most 5 US dollars a night |

With the part [`readers`](readers.md) on, an AI reads the lab's invoices too: set `costCents` to more than 50 then, or the lab sends nothing and its page says why.
**That lasts about two nights.** The lab's company is no pilot, and for such a company an AI is asked to read 40 invoices, and for 5 US dollars, counted over all time; a reading that was not used counts too. At 20 a night the third night is read by code alone, and so is every night after it: the lab then no
longer measures the readers. The page says how many an AI read. No setting raises that number; a new company for the lab, with a new key, starts again at 40.
With `costCents` above 0 the job asks the sandbox before each invoice what it has spent, and stops while the dearest single invoice (half a dollar) would still fit. It believes the sandbox's own
count (`spent_micros` of `GET /v1/engine`); whether that count holds what the readers on Azure cost was not tried.

## What it does not protect, and what it does not test

- **It stops nothing.** It measures the checks that are there. With the part [`shield`](shield.md) on, Azure is asked about each of its invoices that nothing else holds, below 0.05 euro a night. The page says how many it looked at, and for how many
  it gave no answer: those are held, and the headline says how many forged ones were stopped for that alone. This comes from what the sandbox says of each invoice, not from what is switched on.
- **A fixed list.** The makers of the checks wrote the tricks. Somebody who sees what was stopped does it differently.
- **Only PDF files with text, through the API.** No scans, photos, e-mails, senders or electronic invoices.
- **Few suppliers, many invoices.** Two suppliers are on file in a new company, and one of them has a fixed contract, so all of it comes from one. Two invoices that come to almost the same sum look like a copy, and that is
  then an alarm of the lab's own making. Put more of the sandbox's suppliers on file (below).
- **Only the lab's own company.** The job sends nothing unless the key is of a sandbox company with the short name it was given, and never to a pilot company: that is a customer's.
- **The key is an admin key.** A key that may hand in an invoice has to be one (`cloud/src/auth.ts`: `ap` is a person's). It can do in that one company what an admin key can: read everything, make other keys. It cannot approve a payment. That is
  why the company is the lab's alone and holds nothing else.
- **The records are not locked.** Nobody can change or delete one for `keepDays` days, the job included. Whoever manages the resource group can take that rule away. The server cannot.
- **A night that fails is not run again**, also not by hand: the first start of a day is that day's record. A job started by hand after 01:40 finds the night there and ends.
- **The page is for everybody** who can reach the server. It shows made-up invoices and the checks' own words about them, so also what gets through.

## Switching it on

1. `bash owner.sh stage` in the portal's Cloud Shell says what to press: the company `fraud-lab`, a sandbox company and no pilot (the lab refuses one), with 700 invoices a month, since 20 a night is 620; its owner's passkey; and a key that may read and manage everything, for 365 days at most. The raise waits a day, or for a second admin; until then the lab stops after five nights and says so.
   You paste that key once. The script asks the sandbox whether it is the right one and puts it in the vault as `fraud-lab-key`, without showing it. It asks for no key of the platform admin's: that one opens nothing without the passkey, which only a browser has.
2. `bash owner.sh values` prints `AZURE_PARTS_VALUES` with the lab in it, and the company among `companies`. Without that the sandbox takes no invoice in for it.
3. Better figures, not needed to begin: make some practice invoices in that company and put their suppliers on file. The lab uses every supplier of the sandbox's list that is on file with its own account.
4. Add `fraudlab` to `AZURE_PARTS` and run **azure-deploy**, `new version`. The run refuses it without the key in the vault, or when the company is not among `companies`. The next night is the first.

With `readers` on, `costCents` has to be there too (`values` puts 100), and expect an AI to read about two nights in all ([What it costs](#what-it-costs)).

A new key: `bash owner.sh stage` once more, and deploy again. 
**Give the lab a new company every 150 nights**, and let the old one's owner close it (`POST /v1/close`). Its papers are never deleted while it is open: 20 a night, and [the nightly backup](backup.md) takes 5,000 files of all companies together. With 20 a night and nothing else that is full after 250 nights,
and from then on there is no backup of any company; `backup_nearly_full` says so from 3,500 on, after 175. A closed company is purged after 30 days, its papers with it. The list that the job reads at the end of a night grows as well.

| In the job's log | |
|---|---|
| `fraud_lab_night` | The night is on record: how it ended, and the counts |
| `fraud_lab_stopped` | Why it did not go on: `key_refused`, `not_the_lab`, `door_closed`, `quota`, `reader_costs`, `cost_limit`, `no_supplier`, `no_answer`, `time`, `fault`. The page says it in words |
| `fraud_lab_night_there` | A record of this day was there already; nothing was sent |
| `fraud_lab_failed` | Nothing could be written down. The page then says that the lab did not run, or did not finish |

## Switching it off

Take `fraudlab` out of `AZURE_PARTS` and deploy: the page is gone. The same run takes the nightly job away, and what its identity `purser-fraud-lab` may do; the identity itself
costs nothing. Revoke the key in the company and delete it in the vault. The records can be read for as long as they are kept.
To delete them earlier, delete the rule on the container first, then the container. The rule is not locked, so whoever manages the storage account may be able to delete all of it at once.

## Not tried

The job is made in the same deployment that gives its identity the rights to its image and its key. Azure says that a new right can take some minutes to work: if the run stops there, the server that runs was not touched, and starting it again helps.

The job reaches the app by its public address from inside the same environment. Azure's own name service may answer that with an address inside the environment; the job, unlike the server, may go there. When `AZURE_ALLOWED_RANGES` is set, the app may
refuse the job: then the page says `The sandbox did not answer` or that the key was refused.

## Sources

learn.microsoft.com, read on 30 December 2026: Container Apps jobs (schedules are in UTC), Container Apps billing (jobs are charged at the active rate), container-level WORM policies, immutable storage overview, the template of
`immutabilityPolicies` 2025-06-01, built-in roles for storage. Container Apps' free grant of 180,000 processor-seconds a month is used by the server and is not counted here.
