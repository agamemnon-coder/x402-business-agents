# Send a forged invoice: a visitor tries this very sandbox

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Built and run on a developer's machine, with
the real engine and no Azure behind it; it has not been deployed, and no real Azure service has answered it yet.

On [the page about the sandbox](about.md), `/v1/azure`, somebody chooses one of four invoices: with another account number, with a hidden order to the AI, the same one twice, or an honest one.
The server makes a new one, hands it to one made-up company through the ordinary upload, and the page shows what really happened: the words of the paper, each step with the time it took, which service
of Azure's was asked, and the outcome in the largest letters on the page. An honest one ends where a person has to sign. If a check misses the trick, the page says that just as large, and counts it.

```text
a press: one of four words ──► the fraud lab's own generator ──► POST /v1/engine/documents of ONE made-up company ──► every check that is on
                                                                                                                         │
the page asks after that one run, by an id nobody can guess ◄── the engine's own events, and the invoice as it stands ◄──┘ ──► put aside when it is over, and again when the server starts
```

## What is real, and what is slowed down

- **Nothing is acted out.** The words come from the invoice that was made, the times and codes from the engine's own events ([engine-events.md](../../../docs/engine-events.md)), the outcome from the invoice as the engine has it. It is
  judged as [the lab](fraudLab.md) judges: stopped for what it was only when a finding that holds it names the trick, and of a copy only when it names the very invoice that was copied.
- **Without an AI one paper took between 0.06 and 0.2 second on a developer's machine.** How long it takes on Azure is not known. The page shows the steps one after another, slower than they were, with the times they took, and says so. Who asks their device for no motion gets all of it at once.
- **A service is named only when it was asked, and the server's own only when it runs there.** Azure Container Apps tells each container its app and revision (`CONTAINER_APP_NAME`, `CONTAINER_APP_REVISION`); without both the page says "this server". Azure AI Content Safety is not asked about an invoice that Purser's code stopped already, so for a forged one it mostly says "not asked". The second copy of the log is asked what a payment
  asks it: whether every step is in it.
- **Who read it is told once the invoice itself says so.** An AI that was asked and gave nothing that could be used is not named as its reader: code was, and the page says that the AI's answer failed.
- **The trick is told at the end.** What the page gets while an invoice is under way has the paper as a person sees it, and nothing of what is wrong with it.
- **The papers are easy ones on purpose.** One layout, in English, from the suppliers the company has on file. What other layouts do to the checks is what the lab measures, and there honest ones are held.
- Before anybody presses, an example lies there, and it is called one.

## What it cannot do

| | |
|---|---|
| **Take anything of a visitor's** | They choose one of four words. Any other word, field, file or length is refused before anything runs |
| **Approve, propose or pay** | It is given six things of the company's engine: its state, its events and the number of the newest, one invoice, the suppliers and the reset. None of them does. `test/azure-live.test.ts` looks afterwards: nothing was put forward and nothing paid |
| **Use a company that could pay by itself** | The company is looked at before every press and again before every run: made up, a sandbox, no pilot, not closed, no limit up to which it pays alone, no practice limit, payments not frozen. Otherwise nothing is sent |
| **Leave something payable behind** | When a run is over, before the next one, and when the server starts, whatever is unpaid in that company is put aside, by the sandbox's own reset, which deletes nothing. A deploy in the middle of a run can leave an honest one ready and payable until the next server is up: that server does this first, and nobody can press before it worked. A deploy that takes `live` out, or names another company, does not do it for the old one: see [Switching it off](#switching-it-off). The reset refuses while a payment waits there: then the page says so, the log once (`azure_live_in_use`), and it is tried again each minute. It is also why an honest one is not taken for a copy of an earlier one |
| **Show another run or a company** | A run is read by its own random id, for ten minutes, from the server's memory. An account number is told by its country and its last four |
| **Run away with the server** | One at a time and four in line; 12 in any ten minutes from one address, and half of a day's at most; `day` a day for everybody together, counted in the database, so a restart does not begin it again. An address is only remembered in memory, so a restart does forget that. After 90 seconds a run is said to be late, and none begins while it is still in the engine |

**Where these invoices are.** In the engine of that one company, and nowhere else: its owner sees them in the portal, as archived ones. Each says on its foot "Not a real invoice", the supplier is made up and every account is a published test account.

**How much stays.** The company takes 500 invoices, and then the page says that it is full. Every check of a new one reads all that are there, in the one process that also serves and pays for everybody else. Measured on 31 December 2026 on a developer's machine, with
other work going on beside it: with 500 there, one paper took 0.13 second in the engine, a whole run of the same one twice 2.1 seconds, and the server answered nobody else for up to 0.42 second at a time (with 12 there: 0.05, 1.0 and 0.09). They take about 18 MB, and 500 of the 5,000
files that [the nightly backup](backup.md) takes for all companies together. A full day of 40 is up to 80 invoices, since the same one twice is two: **so a busy stage is full within a week or two.**

**To begin again:** make a new company as below (`live-stage-2`), put its name in `companies` and in `live` in place of the old one, and deploy. Then let the old one's owner close it (`POST /v1/close`, or in the portal). It is purged after 30 days, its papers with it. Nothing here empties a
company: an engine that is wiped would be older than the copy of its log outside, which is what that copy is there to notice. The counts of each day are kept for 31 days, without anything of who pressed.

## What the other parts notice

- **The nightly lab** has a company of its own. The deployment refuses the same one for both.
- **The alarms** are about payments, ledgers, mail and parts. None is about an invoice that was stopped.
- **Purser's own watch over a company** (`src/guard/`) does see hidden orders. With three in a day it calls that a campaign, in this company's own log, and tells this company's own channels. Give it none, and no other company hears of it.
- **The second copy of the log** gets this company's rows too, about nine for each invoice, and never goes back: nothing here wipes a ledger.
- **The readers.** With [`readers`](readers.md) on and asked, an AI reads the first 40 invoices of such a company, for 5 US dollars at most, over all time. From then on code reads them, and the page says so.

## What it costs

| | |
|---|---|
| The server | Nothing more than it costs already |
| `shield`, 0.3418 euro for 1,000 records of 1,000 characters ([shield.md](shield.md#what-it-costs)) | The longest text of 59 of these papers was 620 characters: one record. A run asks at most twice. **A full day of 40 is at most 0.03 euro, and of 200 at most 0.14**; a month of full days 0.85, or 4.25 |
| `readers` | At most 5 US dollars, once |

## Switching it on

1. In the sandbox, as its platform admin: make a company `live-stage` with `sandbox: true` and without `pilot` (`POST /v1/admin/tenants`). Its name is printed on the invoices. Give it no limit to pay alone and no practice limit.
2. Raise its invoices a month: a new company has 100, and 500 is all it ever takes (`POST /v1/admin/tenants/{id}/pilot` with `invoice_quota` and a `reason`). A raise waits a day, or for a second admin.
3. In `AZURE_PARTS_VALUES` name it as made up, and as the stage: `"companies": ["live-stage"]` and `"live": { "company": "live-stage", "day": 40 }`.
4. Put `live` in `AZURE_PARTS`, beside `about`, and run **azure-deploy**, `new version`.

More suppliers on file make the papers less alike; a new company has one that is used.

| In the server's log | |
|---|---|
| `azure_live_not_taken` | A press that was not taken, and `why`: `address`, `line`, `day`, or what is wrong with the company: `no_company`, `company_closed`, `not_made_up`, `no_engine`, `frozen`, `pays_alone`. Of these the page only says that nothing can be sent; of `full`, `share` (half of a day from one address) and `starting` it says that |
| `azure_live_in_use` | A payment waits in that company, so what lies there cannot be put aside. Decide on it there, or let it run out; the stage opens by itself within a minute |
| `azure_live_failed` | A run without an outcome: `closed` with `detail` (`in_use`; `pays_alone`; `no_supplier`; `invoice_quota`), `fault` |
| `azure_live_late` | A run that was not over after 90 seconds |
| `azure_live_not_put_aside` | The engine did not answer when it was asked to put them aside. Nobody can press until it did |

## Switching it off

Take `live` out of `AZURE_PARTS` and deploy: both addresses answer 404 and the page is as it was without it. Then look once at the invoices of the old company, also when you only named another one: a run that this deploy cut off may have left an honest one that is ready. Reject it there, or close the company. Nothing pays it without that company's own passkey. The company stays, with its archived invoices, until it is closed.

## Not proven

- How long each step takes on Azure, and what its own services answer about these papers.
- How the page feels with an AI reading: some seconds of waiting, which were only looked at with made-up answers.
