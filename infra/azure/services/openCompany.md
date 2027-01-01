# The open company: a made-up company that does its own administration, in public

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Built and run on a developer's machine, with the real engine and no Azure behind it; it has
not been deployed, and no day of it has passed on Azure yet.

[The page about the sandbox](about.md), `/v1/azure`, opens with a company that does not exist. Twelve times a day an invoice comes in, made up by Purser. The same engine that every company here has reads it, checks it and books it. What is small
and honest is paid by a rule that the company's owner signed once; what is large waits for that owner's passkey; three a day are forged. Anybody can watch, and every invoice stays on the wall: one ring each, one column a day.
**What got through is the heaviest mark there.**

```text
the server's clock ──► one invoice, at a minute of its own in every two hours ──► the engine of ONE made-up company ──► its ledger ──► the page, which only reads that
                          │ honest: the engine draws it itself and writes that down ───────────► the signed rule may pay it
                          └ forged, or honest in an odd layout: the fraud lab's generator, the ordinary upload ──► never paid without a person
```

## What is true of it

- **Every figure, ring and time is read from that company's own ledger**, by the company's id. The page asks no engine, keeps no count of its own and has no example in it. The one thing the ledger cannot know is beside it: what the maker of an invoice knew, whether it was forged, how, and what was printed
  on it. `test/azure-open-company.test.ts` adds the figures up again from the engine and from the books.
- **Forged or not is the maker's word. Stopped or not is the engine's**, at the moment the invoice came in: put where nobody can pay it, it was stopped; called ready, it got through, whatever a person did with it later.
- **"Needed a person" counts every invoice that the rule did not pay**: signed, waiting, held for nothing, and each forged one, since a person has to end what a check began.
- **The engraved seal stands for one thing:** a payment that a person signed with a passkey. It is drawn from the hash of that payment's own terms ([src/ui/seal.ts](../../../src/ui/seal.ts)).
- **It follows along.** The page asks every three seconds whether anything changed while an invoice is due, and every twelve in between, so that a hall with one address stays under the server's limit for it. A new invoice lands on the desk, its steps come in one after another with the second each really happened, slower than they were, and its ring takes its place. In between it shows the newest of each kind in turn, with when that one came.
  That can be paused, and who asks their device for no motion gets none.
- **Each ring opens its invoice:** the paper, who said what, its place in the books with its VAT, its fingerprints, and of a forged one what was wrong and which check saw it. Each has an address of its own, `/v1/azure?invoice=12`, which also works without a script.

## What it cannot do

| | |
|---|---|
| **Pay, propose or approve** | The clock is given five things of an engine: the suppliers, what a document would be, the two ways of filing one, and the copy of the ledger for the page. None of them pays. What the signed rule allows is paid by whoever reads that rule (`cloud/src/selfPayRun.ts`), which is told of the engine's own papers and of no other. **That file is not joined yet: until it is, every invoice waits for a person, and the page says so** |
| **Pay a forged one by itself** | A forged one has no word of the engine that it was made here, so the rule does not cover it, also when every check missed it |
| **Use another company** | Before every invoice: made up and named so, a sandbox, no pilot, not closed, payments not frozen. Otherwise nothing is filed |
| **File one twice, or catch up** | An invoice's place is taken in one statement, with the hash of the very document, before it is filed. Of two clocks at once the second finds it taken. A server that stops in between leaves a place without an invoice; a moment that was missed stays missed |
| **Run on without end** | 12 a day, and 450 in all. Then it stops and the page says that it is full |
| **Show anything of anybody else** | No other company's row is read. Of an account its country and last four, no address of a mail. `GET /v1/azure/open`, the figures as data, has no free word in it at all |
| **Cost more with a crowd** | One look in three seconds serves everybody, before which stands the server's own limit for each address |

## What the month looks like

One month of the real engine, with code alone reading, on a clock that was moved from one invoice to the next, with the owner coming by once an evening (1 January 2027, [the script](../../../test/support/openMonth.ts)). The rule for paying by itself was joined for it. **It is no figure of the sandbox:** the page shows those.

| 34 days | |
|---|---|
| Invoices | 408: 306 honest and 102 forged |
| Paid by the signed rule | 242. In the first three days hardly any: a person signs the first payment to each supplier |
| Signed by the owner | 39, and 1 paid after a press |
| Forged and stopped, got through | 88, and **14**: wrong VAT 4 of 11, "already paid" 3 of 11, an order to the AI 3 of 12, a changed amount 2 of 12, the same one under another number 2 of 11; none of the four other tricks |
| Honest and held for nothing | 15 of the 23 that came in an odd layout by the upload, and none that the engine drew itself |
| Still waiting | 9 |
| Needed a person | 166: all but the 242 |

**What it asks of the server.** The month took 19 minutes with three other builders on the same four processors. From about 300 invoices on one moment took up to 7.7 seconds from its place to the page, and the longest single thing in it, bringing the copy of the ledger along, 3 seconds. How long the server answers nobody else in
that time was not measured here; [live](live.md) measured 0.42 second with 500 invoices on a quieter machine. Twelve such moments a day is what it comes to.

**What it asks of a viewer.** The page is 232 kB as it stands, with every invoice, and the font. After that 45 bytes each time nothing changed, and 49 kB when something did. To look everything up took 0.06 second the first time and 0.02 after that, once in three seconds for everybody.

## What it costs

| | |
|---|---|
| The server | Nothing more than it costs already |
| `shield`, 0.3418 euro for 1,000 records ([shield.md](shield.md#what-it-costs)) | One record for most invoices, and only for those nothing stopped before: at most 0.15 euro for all 450 |
| `readers` | At most 5 US dollars for such a company, once, for its first 40 invoices. From then on code reads them, and the page says who read how many |

## Switching it on

1. **The company.** In the portal under Platform: a new company with the address `open-company` and a name to your liking, which is printed on every invoice. Pilot company unticked. Limits: 450 invoices a month or more. That raise waits a day.
2. **Six suppliers on file.** A new company has two, and only one of them can be used here. Sign in as its owner, make practice invoices under Invoices until each of these came by, and press "Put on file" on each: Schoonhuis Facilitair, Duinwater Levering, Polderstroom Energie, Nordlicht Hardware,
   Donaukanal Bürobedarf, Schelde Frigo Logistics. Not Kanaalweg Transport: it has the test account of Polderstroom, and two suppliers with one account is what a check stops. Turn down the invoices you used for it. With fewer suppliers fewer small invoices fit, since several of one supplier that
   together pass the limit look like one bill that was cut up, and a person is asked.
3. **The limit and the rule.** Under Security: what Purser may pay without a signature, **2,500 euros**, and once it is there "Paid by itself", up to 2,500 for one, 12 a day, 5,000 a day. Both with the owner's passkey. Small ones are 16 to 64 euros, large ones come to more than the limit, whatever it is. Without a limit the maker goes by 500.
4. `AZURE_PARTS_VALUES`: `"openCompany": { "company": "open-company", "day": 12 }`, and the name among `companies`. Not the company of `live` or of `fraudlab`: the run refuses it.
5. Put `openCompany` in `AZURE_PARTS`, beside `about`, and run **azure-deploy**, `new version`. The first invoice comes within two hours; the page says at what minute.

**Then once a day a minute of the owner:** sign the large one, and in the first days the first invoice of each supplier. What is forged and lies there ready is for the owner to see and turn down, as in any company.

| In the server's log | |
|---|---|
| `azure_open_company_still` | Nothing comes in, and `why`: `no_company`, `company_closed`, `not_made_up`, `frozen`, `full`, `no_supplier`, `nothing_to_send` (no supplier can send a small one now without passing the limit together with its earlier ones), `invoice_quota`, `not_filed`, `fault` |
| `azure_open_company_rule_not_asked` | The rule gave no answer. The invoice waits |
| `azure_open_company_not_synced` | The copy of the ledger for the page is behind. The next one brings it along |
| `azure_open_company_not_shown` | The page could not read it, and is shown without |

## Switching it off

Take `openCompany` out of `AZURE_PARTS` and deploy: its three addresses answer 404 and the page is as it was without it. Nothing is deleted: on again, the same wall is there. To begin anew, make a new company and name that one. The old one's owner closes it (`POST /v1/close`); it is purged 30 days later. What
the maker wrote down of each invoice stays in `azure_open_invoices`, all of it made up.

## What the other parts notice

- **The server itself.** Every check of a new invoice reads all that are there, in the one process that serves everybody. See the month above for what that came to.
- **The second copy of the log** gets this company's rows too, and never goes back. So never wipe this company's engine.
- **The nightly backup** takes its papers: 450 files of the 5,000 for all companies together.
- **Purser's own watch over a company** sees the hidden orders and may call three in a day a campaign, in this company's own log. What it holds back then needs its owner.

## Not proven

- That it runs for a month on Azure. What is measured is a month of the real engine on a clock that a test moves.
- How long an invoice takes on Azure with an AI reading it. Then the page shows each step when the ledger has it.
- The reverse charge: bills from abroad are booked without it while code alone codes them, so "VAT to pay" is 0. The page says that.
