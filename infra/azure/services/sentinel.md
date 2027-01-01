# Microsoft Sentinel: an incident out of lines that say little by themselves

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Written and tested on 31 December 2026 against rows that Purser's own code wrote. **It has not been
made on Azure yet, and nobody has seen an incident there.**

The part [`monitor`](monitor.md) already keeps Purser's security log outside the server, and its alarms ring for one line that is bad. Seven rules of Microsoft Sentinel read the same log for what no line says alone,
and make one incident of it: what happened, who, from which network, what to do, in Dutch and in English, and a link to the page in Purser.

**Not Purser's own watch.** `npm run sentinel` and [docs/security/sentinel.md](../../../docs/security/sentinel.md) are about *Purser Sentinel*, which is part of Purser, sees one company at a time, and can hold a payment. This is a service of
Microsoft's with a name that looks like it. It sees all companies of this server together, from outside, also when somebody has the server. **It tells, and stops nothing.**

```text
security_log ──► PurserSecurity_CL (monitor) ──► seven rules ──► an incident ──► one alarm ──► the owner's mail
```

## The seven

| Rule | An incident when | An honest day that stays silent | MITRE ATT&CK |
|---|---|---|---|
| `guessed` | Five wrong passkeys or more within an hour, then a right one, from one network at one company | Two slips and then right; many wrong ones and none right | T1110 Brute Force |
| `account` | A new supplier's account was put on file and a payment to it signed within a day, **and** from a network that person had not used in two weeks, or with a passkey of less than three days | A first bill of a new supplier, put on file and paid from the usual place | T1657 Financial Theft |
| `places` | One person at work from two places more than 500 kilometres apart, faster than 900 kilometres an hour | A flight; a border nearby; a network nobody can place | T1078 Valid Accounts |
| `key` | An API key asks for a route it never asked in two weeks, or works at an hour outside its own | Its ordinary round, also an hour late; a key with less than twenty rows on five days | T1550 Use Alternate Authentication Material (.001, application access token) |
| `decoy` | A planted key, a login phrase that only a decoy page gives out, or an account number of nobody was used | A robot that was served decoy pages; a made-up key of that form | T1552 Unsecured Credentials |
| `control` | An owner or the CFO was taken out or lost that role, and a limit went up, within a day, whichever came first | A clerk who leaves; a limit that goes down; more invoices a month | T1098 Account Manipulation |
| `companies` | One network was refused at three companies or more, six times or more, within an hour | A bookkeeper of three companies who slips at one | T1110 Brute Force (.003, password spraying) |

What goes on is one incident for a day, not one each quarter of an hour. `account` and `key` look once an hour, because they look back two weeks; the others every fifteen minutes. The log leaves the server every five minutes, so an incident comes **about 10 to 25 minutes** after the fact, for those two up to
an hour and a quarter, and its mail up to fifteen minutes later. That is reckoned and not measured.

The queries are in `sentinel/`, one file each, with their names and severities in `rules.json`. `test/azure-sentinel.test.ts` lets the cloud's own code write the rows, most of them by real requests, sends them as the server does, and asks each rule of the attack and of its honest
twin. Microsoft's own parser (`@kusto/language-service-next` 12.4.1, with the table's columns) found nothing wrong in the eight on 31 December 2026; ask it again after a change.

Three more come with [`defence`](defence.md), about Azure itself and not about Purser's log: an alert of Microsoft Defender, something seldom done in Azure's management, an image from a stranger.

## What Purser says more for this

Three things in the security log are new, in every Purser Cloud: what a signature was for (`signed_for`), for which supplier as a short mark and never by name (`payees`, [payeeMarks.ts](../../../cloud/src/payeeMarks.ts)), and what role somebody had who was taken out (`was`). A test supplier that is put on file without a
signature now has a row too. The mark is no secret: who guesses the name can check the guess.

## What it costs

Azure's price list for swedencentral in euro, before tax, read on 31 December 2026 (prices.azure.com/api/retail/prices).

| | A month |
|---|---|
| Everything that comes into the workspace, 5.0955 a GB, the server's own log too. It takes 0.16 GB a day at most | at most 25.28 |
| The first 31 days, up to 10 GB a day ([Plan costs](https://learn.microsoft.com/azure/sentinel/billing), page of 5 December 2026) | 0 |
| The alarm that sends the mail, every 15 minutes, 0.4558; each further open incident 0.0456 | 0.46 |
| The rules, the incidents, and keeping the log 90 days in place of 31 | 0 |
| **Together** | **0 to 26** |

The 5 GB a month that are free without Microsoft Sentinel are not free with it. How much really comes in is on the workspace under *Usage and estimated costs*: at 1 GB a month it is 6 euro.

## What it does not see

- **It is late, and it stops nothing.** What holds a payment is in Purser. An incident is for a person.
- **A payment that Purser made alone**, within the limit the CFO set, has no signature and no row, so `account` does not see it. A batch names eight suppliers at most.
- **A person of less than three days**, and a key without a habit, are not judged. A whole company taken over in its first days looks like a company that begins.
- **Where a network is.** Azure asks a free list (GeoLite2), and Purser cuts an address to its network first. A telephone abroad on its own network, and a VPN, can look like a second place.
- **The decoys are Purser's to switch on.** Without `PURSER_DECOY_KEY` and planted keys on this server, only the account numbers of nobody can ring under `decoy`.
- **A flood.** Of what strangers cause, Purser keeps fifteen rows an hour for each network and sixty for all together ([securityEvents.ts](../../../src/lib/securityEvents.ts)). Slow guessing, four an hour, is under every number here.
- **Whoever has the server** can send rows that are not true, or none. `no-sign-of-life` of [`monitor`](monitor.md) rings for silence.
- **Whoever manages the resource group** can switch a rule off.
- Personal data: the ids of people and the network they came from, which are in `monitor`'s copy already. Microsoft Sentinel keeps the entities of an incident 180 days.

## Switching it on

1. Add `sentinel` to `AZURE_PARTS`, beside `monitor`, and run `new version` ([azure.md](../../../docs/azure.md#the-parts)). It asks for no value. `bash owner.sh ready` first, once more: it switches on one more kind of service (`SecurityInsights`).
2. In the portal: **Microsoft Sentinel**, the workspace `purser-logs`, *Incidents*. **From 31 March 2027 it is only in the [Defender portal](https://learn.microsoft.com/azure/sentinel/move-to-defender)** (page of 14 December 2026): connect the workspace there before that day. The rules go along.
3. Try it: sign in five times wrong and then right in one of the made-up companies. The mail comes within the hour.

## Switching it off

Take `sentinel` out of `AZURE_PARTS` and run `new version`. **It goes on costing**: in the portal, Microsoft Sentinel, *Settings*, *Remove Microsoft Sentinel* from the workspace, and delete the alarm `purser-incident`. The log itself and `monitor` stay.

## Sources

learn.microsoft.com, read on 31 December 2026: scheduled analytics rules, ingestion delay, map data fields to entities, entity types, alert details, service limits, plan costs, simplified pricing (all of 5 December 2026), move to the Defender portal (14 December 2026), the templates of `alertRules` and `onboardingStates`
(21 September 2026), kusto/query (join, prev, ingestion_time, geo_info_from_ip_address). attack.mitre.org: the six techniques, the same day.
