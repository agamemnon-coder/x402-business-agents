# Azure Monitor: the security log outside the server, and alarms

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** It is built and tested against
stand-ins, and on in the sandbox on Azure since 30 December 2026 ([run 10](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52833055486)): its rules and alarms were made, and the server started with them. **No alarm has rung yet, and nobody has looked at what arrived.**

Every five minutes the server asks each company's ledger for payments that got stuck, sends the new rows of its security log to Azure, and writes
one line that it is alive. Azure reads those lines, looks at the server from outside, and sends an e-mail when something is wrong.

```text
security_log ──► Logs Ingestion API (one rule, the server's identity) ──► PurserSecurity_CL
the server's own lines ──► Container Apps ──► ContainerAppConsoleLogs ──► seven alarms ─┐
/-/ready ◄── five places outside ──► Application Insights ──► one alarm ───────────────┼──► e-mail
the share's size, once an hour ──► one alarm;  the month's cost, once a day ──► budget ┘
```

## The picture

Two pages in the portal, **Monitor, Workbooks**, *Purser at a glance* in English and *Purser in één blik* in Dutch: written and tested on 31 December 2026, **and not drawn by Azure yet**.

- **Today**, for the owner. One sentence first: Purser is well, or what is not. Then five figures: payments that hang, invoices that wait, who was turned away in a day, the age of the last nightly copy, and what the fraud lab's last night stopped. Then by day what was held and why, the lab's nights, the door, and the month's cost against the budget.
- **Under the bonnet**, for whoever repairs. The payments that hang with their numbers at the bank, how long the engines take, the signs of life, which part is on, the nightly copies and their trials, what is kept outside, every fault by its name, and from which networks people were turned away.

A part that is off says so, and what the server did not say is *not known*: neither is drawn as nought. The workbook holds no figure of its own. Each query runs when somebody looks,
with the rights of whoever looks: **Reader** or **Monitoring Reader** on the resource group is enough for all of it, the budget too. To make it the deployment needs `Microsoft.Insights/workbooks/write`, which its role Contributor has.
Its id is made from the group and the language, so the next deployment finds the same one. What somebody changes in the portal is written over by it: save such a page under another name.

Everything is in `monitor-board/`: `page.json` (what stands where), one file for each query, and `words.json` with every word in both languages. `monitor.bicep` only puts them together. `test/azure-monitor-board.test.ts` does the
same, asks every query of lines and rows that the server's own code wrote, and holds each column that is drawn to one that its query gives. On 31 December Microsoft's own parser (`@kusto/language-service-next` 12.4.1, with the columns of both tables) found
nothing wrong in the thirteen, in either language; `bicep snapshot` 0.50 made the same text of it as the test; and that text fits the schema Microsoft publishes for workbooks. Azure's palette has names and not our colours: `turquoise` stands for our teal, `blueDark` for our ink.

The server writes three things more for it, all of them figures: which parts are on and how long the engines took (in `azure_monitor_beat`), and once an hour, over all companies together, how many invoices came in and how many were held by six kinds of reason (`azure_monitor_invoices`). No company, supplier, number,
amount or word of an invoice is in them. The company that the fraud lab attacks is left out: `parts.bicep` tells the server which one it is.

## What it does for a customer

- A payment that was sent and never answered rings within about half an hour, each one by itself, for a person, before somebody pays it a second time by hand.
- What happened to the server's security can still be read when the server or its disk is gone, and a line taken out or changed in that copy shows.
- When the server is down, somebody hears it from outside. The server does not have to be able to say so.

## The alarms

| Alarm | Rings when | One for each | Looked at |
|---|---|---|---|
| `payment-stuck` | A payout stands SUBMITTING for 15 minutes or more | payment | every 5 min |
| `ledger-refused` | A ledger was refused or its file failed; the server did not start because of one. A ledger that could not be read in three rounds: not known is not "none". A file that another process holds: after 14 to 20 minutes. With `auditCopy` on: the copy outside refuses a ledger, as older or as another one, or proves nothing itself | company | every 5 min |
| `disk-full` | Something could not be written because the disk was full | server | every 5 min |
| `no-sign-of-life` | No line of life for 15 minutes. It is only written when the cloud's database answers | server | every 5 min |
| `alarm-keeps-failing` | One company's alarm, which finishes its payments, failed four times or more over about ten minutes | company | every 15 min |
| `nobody-was-told` | Purser's own push for a security alarm has nowhere to go, or keeps failing; or this log does not reach Azure | kind of alarm | every 15 min |
| `needs-a-look` | Mail lay in the drop for an hour and was not taken; the drop could not be counted twice in a row; a message was given up; a part of the server did not start. With `evidence` on: its ledger holds another entry about a payment, was replaced, or has been away for an hour. With `backup` on: the last backup or the last drill is late, or the drill did not pass | verdict, queue, part or company | every 15 min |
| `down-from-outside` | Three of five places do not get 200 from `/-/ready`, or the certificate ends within a week | server | every 5 min |
| `disk-fills` | The ledgers' share is more than four fifths full | share | every hour |
| the budget | 80% and 100% of the month's amount is spent, or Azure expects more than 100% | month | once a day |

**An alarm that stands is silent until it is over.** Azure sends one e-mail when it begins, and nothing more about it, whatever else happens. That is why
the third column is there: a payment that waits for a person does not keep the next one silent, at that company or at another, and neither does a ledger that stays
refused. The e-mail names the company, and for a payment the request id the bank knows it by. What still shares an alarm: at one company the payments after the twenty
oldest (`more than 20`), two security alarms of the same kind, and a full disk, which is the same disk for everyone.

**A second e-mail says that the lines stay away, not that all is well.** Azure sends it 25 to 45 minutes after the last one, for `nobody-was-told` and `needs-a-look` after about two and a
half hours. A stuck payment, a refused ledger and an alarm that fails are said again about every five minutes for as long as they are so, and their alarms stay up. But:

- `needs-a-look` for a message that was given up ends by itself, since that is said once. What lies in the drop, a part that is not there and a backup that is late are said once an hour, and their alarms stay up.
- `ledger-refused` for a ledger that `auditCopy` refuses ends by itself too, and so does `needs-a-look` for an entry that differs: each is said once. The company is still not paid for, or its proof still does not hold.
- `disk-full` ends when nothing more was refused for want of room. That can be because nothing more was written. Look at the disk.
- Every alarm on the log except `no-sign-of-life` ends when the server itself falls silent. After a "resolved", see whether `no-sign-of-life` rings.

The queries are in `monitor/`, and `test/azure-monitor-alarms.test.ts` asks each of
lines the server's own code wrote, with lines beside them that must not ring, and counts the e-mails when one fault stands for a day and another begins. That test reads the queries with a small stand-in for Azure's query
language. Microsoft's own parser (`@kusto/language-service-next` 12.4.1) was asked on 30 December 2026 and found nothing wrong in the seven, the two that hear of `auditCopy` and `evidence` among them; ask it
again after a change, because the template lets Azure take a query unread (the table is not there before the first line).

## What is sent

One record for each row: when, which kind, the company's id, who (an id), the route, the status, the address cut to its network, and the row's few details.
Every text goes once more through the rules that clean the server's own log and then through those of the security log, because each knows forms the other does not:
phone numbers, keys (Purser's own, the platform admin's too) and tokens are cut out, an account number keeps its last four characters and an e-mail address its domain,
and fields named like a secret are left out. That is tested with planted values. The server's own lines, which the platform sends, go through the first of the two only: it does not know the
form of the platform admin's key (`pak_`). No line that holds one was found. It is still not anonymous: who has the ids can look up who they are.

A row counts as sent when Azure answered yes to its whole batch. Otherwise the batch goes again five minutes later, so a row may be there twice and is
never skipped. At most 500 rows go in a round. Every record has the line as it was hashed, so the copy can be checked. Not tried against Azure yet:

```sh
az monitor log-analytics query -w <workspace id> -o tsv \
  --analytics-query 'PurserSecurity_CL | where Source == "purser-azure" | order by At asc, RowId asc nulls last | project Line' > copy.ndjson
npm run log:check -- copy.ndjson
```

## Timings of requests

Not sent, and Application Insights is used for the look from outside only. Its tables for requests and dependencies do not take the Logs Ingestion API
(their reference pages say so). Azure takes OpenTelemetry's protocol over HTTP, but Microsoft describes that for the OpenTelemetry Collector, a second
program beside the server, and not for a program that sends by itself; a guess at it could not be tested here. What the platform measures already, without
anything of ours, under the app's Metrics: `Requests` by status code, `ResponseTime` (a preview: the average, by status code), `RestartCount`, `Replicas`,
`CpuPercentage`, `MemoryPercentage`. Nothing there says which page was slow, or how long a call to another service took.

## What it costs

Azure's price list for swedencentral in euros, before tax, read on 29 December 2026 (prices.azure.com/api/retail/prices); 730 hours a month.

| | A month |
|---|---|
| Four alarms on the log every 5 minutes, 1.3673 each; three every 15 minutes, 0.4558 each | 6.84 |
| Five places that look every 15 minutes: 14,600 times 0.0006. Every 5 minutes it is 26.28 | 8.76 |
| The log. 5 GB a month are free, then 2.7255 a GB; the workspace takes 0.16 GB a day at most, so it stays under that | 0 |
| Keeping it longer than 31 days, 0.0235 a GB | a few cents |
| Each further alarm that stands at the same time under one rule: 0.1367 at every 5 minutes, 0.0456 at every 15; the first is in the rule's price | 0 when all is well |
| Alarms on measured values (ten are free), e-mails, the budget | 0 |
| The picture: a workbook has no price in Azure's list, and asking tables of the plan Analytics is in the price of the log | 0 |
| **Together** | **about 16** |

**Microsoft Sentinel is not switched on.** It would sit on this same workspace and cost 5.0955 euro for each GB that comes in (swedencentral, pay as you go, read on 31 December 2026), the first 31 days free: with the workspace's limit of 0.16 GB a day at most 25 euro a month, and it takes the place of the
free 5 GB. For that it puts alarms that belong together into one incident, has rules and searches for known attacks on Microsoft's own services, can start a reaction, and reads Azure's activity log and Defender's alerts for nothing; from 31 March 2027 it is in the Defender portal only. Its ready rules know Microsoft's tables and not
`PurserSecurity_CL`, so for ours the rules would have to be written, and the seven above already send what a person has to know. It is worth its price once more than this one server has to be watched together, or a customer asks for a place where all its security logs meet.

## What it does not protect

- **It tells; it stops nothing.** No alarm holds a payment or switches anything off, and the budget does not stop spending.
- **The costs are late.** Azure's figures are 8 to 24 hours old and are compared once a day. The budget sees this resource group only: the address and the
  balancer of the Container Apps environment are in a group of their own (`ME_...`) and are not in it. Keep a budget on the subscription as well.
- **Very many at once.** Azure sends an address 100 e-mails an hour and starts 300 alarms a rule at a time. When the bank is silent for many companies, some
  e-mails are missing: the portal's list of alarms has them all, up to those 300.
- **The daily limit makes it deaf.** Over 0.16 GB in a day the workspace takes nothing more until its next day. The Logs Ingestion API may still answer yes then,
  so rows of that time can be missing in Azure; `log:check` shows the gap, and Purser's own table still has them. `no-sign-of-life` rings.
- **A message nobody reads.** It is not repeated for as long as the alarm stands. Purser's own push for a security alarm comes back a few times until an admin has seen it; this does not.
- **Someone who manages the resource group** can change an alarm or delete the log. The chain in the lines shows a change, but not that the end was cut
  off, unless the last `head` in the server's own log is compared (`--head`).
- **The way in is on the internet.** It takes a Microsoft Entra token of an identity with the role on this one rule, and no key. The server's identity can add rows there; it can
  read, change and delete none. A private way needs a collection endpoint behind Azure Monitor's private link, with a private endpoint in the network.
- **Whoever breaks into the server** can send rows that are not true, and stay silent. What was sent before stays.
- **A company that is erased in Purser** stays in the copy, as an id, until the days of `keepDays` are over.
- **A place of the five** may call from another country. It asks `/-/ready`, and gets one word.
- **An address list.** With `allowed` in `app.bicep`, the five places are shut out and `down-from-outside` rings always: leave `site` empty then.
- **A planned stop.** A deployment stops the old server first. It takes minutes, not fifteen; a longer one rings.

## Switching it on

1. Add `monitor` to `AZURE_PARTS`, with three values in `AZURE_PARTS_VALUES`: `tell` (who gets the e-mails; it is a secret of the workflow, never in the repository), `budgetAMonth` (0 for no budget: Azure keeps none for some kinds of subscription, a Sponsorship among them), and `budgetFrom`, the
   first day of this month. Leave that date as it is later on. Run `new version` ([azure.md](../../../docs/azure.md#the-parts)). The look from outside is made only when `AZURE_ALLOWED_RANGES` is empty.
2. Azure sends each address a message that it was added to an action group. Send a test message from the group in the portal.
3. The server gets its three settings in the same run, and a fourth while `fraudlab` is on (`AZURE_MONITOR_LAB`). With some of the three missing, or one misspelled, it does not start. In the minutes between the two, `no-sign-of-life` or `down-from-outside` can ring.
4. Within five minutes the server's log has `azure_monitor_beat`. A new role can take some minutes to work: `log_shipping.failed` with 403 until then.

| In the log | |
|---|---|
| `azure_monitor_beat` | Alive. How many companies, stuck payments and ledgers that could not be asked; whether the log went out, and how many rows wait; which parts are on; how many calls the engines answered since the last one, and within how many ms half of them, all but the slowest twentieth, and the longest |
| `azure_monitor_invoices` | Once an hour, for today and for yesterday (UTC): how many invoices came in, how many were held and by what kind of reason, and how many wait now. All companies together |
| `azure_monitor_invoices_unknown` | That could not be counted. The picture has a gap then |
| `azure_monitor_payment_stuck` | One for each payment, every five minutes: the company, the payment's request id, how many minutes it stands, and how many stand there. No amount and no name |
| `azure_monitor_payments_unknown` | A ledger that could not be asked, with the reason, every five minutes |
| `azure_monitor_no_beat`, `azure_monitor_log_failed` | The cloud's database did not answer |
| `log_shipping.sent`, `log_shipping.failed` with source `purser-azure` | Rows Azure took, with where the chain stands; or why it did not |

A stuck payment: do not pay it by hand. The server asks the bank again by itself, later each time. Look the payment up at the bank by its request id (in the e-mail, `payment`) first.

## Switching it off

Disable the rules `purser-*` in the portal first, or `no-sign-of-life` rings. Then take `monitor` out of `AZURE_PARTS` and run `new version`: the server asks no ledger and sends nothing. To stop the cost, delete the seven log rules and the test `purser-ready`. The two workbooks may stay, and say that Purser gives no sign of life. The table goes with its rows when it is deleted; Purser's own log is not touched.
The server's own lines still go to the workspace: that is `foundation.bicep`'s.

## Sources

learn.microsoft.com, read on 29 December 2026: alerts overview (stateful alarms, when one is resolved), log search alert rules (splitting by dimensions, what it is charged), service limits, Logs Ingestion API (overview, limits), data collection rules, daily cap, standard columns, tables reference (ContainerAppConsoleLogs,
AppRequests, AppDependencies), log search alerts, availability tests, OpenTelemetry protocol ingestion, Container Apps metrics, metrics of Azure Files, built-in roles, budgets, and the
templates of each resource; kusto/query (summarize). On 31 December 2026: workbooks (overview, templates, data sources, tiles, grids, text), the template of `Microsoft.Insights/workbooks`, the table ContainerAppConsoleLogs, budgets (get), built-in roles for Monitor, kusto/query (null values, arg_max, bin, datetime_diff), and Sentinel's billing; its price from prices.azure.com. azure.microsoft.com/pricing/details/monitor, the same day: the first time series is in the price of a log alarm.
