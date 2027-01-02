# Microsoft's own security, switched on: what it finds is in Purser every morning

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Written and tested on 1 January 2027 against stand-ins. **Nothing of it has run on Azure yet**: [what that leaves open](#not-proven).

Azure has a great many services that protect something. This part switches on the ones that catch something here that nothing catches now, and leaves the others off, [each with its reason](#what-was-weighed-and-left). It is one word in `AZURE_PARTS`, `defence`, and it brings [`sentinel`](sentinel.md) with it.

**A finding stops nothing.** It holds no payment, changes no setting, and is never told to a model. It is for a person.

```text
Defender for Cloud ─┐                              ┌─► one line on the platform's page, with the list behind it
Azure Policy ───────┼─► a job, each morning 06:00 ─┼─► the number and the time on /v1/azure, and never which
Microsoft Sentinel ─┘    (an identity of its own)  └─► a mail when nobody looked for a day
        ▲
        └── an alert of Defender, something seldom done in Azure, an image from a stranger ─► an incident and a mail within half an hour
```

## What is in it, and what each is for

| Piece | It protects against | Nothing else here did |
|---|---|---|
| **Defender for Resource Manager** | Somebody who got hold of the owner's or the deployment's sign-in and goes through Azure with it: from an odd address, with a burglar's tools, from the management to the data | Purser's own log sees who comes in at Purser. Nobody looked at who comes in at Azure |
| **Defender for Key Vault** | The server's keys being read by somebody, from somewhere or in a way that is not usual | Who read which key was written down, and no one read that |
| **Defender, the images in the registry** | A hole that becomes known in a package of the image *after* it was built. It looks again each day at images of the last 30 days | The build looks at its packages when it builds. An image that runs for weeks was not looked at again |
| **Defender for Cloud, its free part** | Something in Azure that is not set as Microsoft advises | No one compared |
| **Azure Policy, five rules of our own** | [Below](#the-five-rules). One of them closes the widest right there is here | The approval in GitHub was all that stood in front of it |
| **Azure's activity log, and a rule on it** | The server's keys being asked for through Azure, somebody in the container, a guard or an alarm that is switched off or changed, something with data deleted, a store told to copy itself elsewhere; and a right, a vault, a store or a door changed by somebody else than the deployment | It was kept 90 days at Azure, and no one read it |
| **The registry's log, and a rule on it** | An image put there by somebody who never did | It is on the internet, behind Azure's sign-in alone |
| **Azure Backup, a copy out of reach** | Whoever can manage this sandbox, and destroys it: the ledgers with their backups. And the loss of a whole data centre | The backups lie in the same account as what they are for, and their rule can be taken off |
| **A mail when Azure itself has a fault** | Looking for a fault in Purser when it is Microsoft's | |

## The five rules

Azure asks them each time something is made, changed or deleted in the group, whoever does it. They are in [`defence/rules.json`](../defence/rules.json), each with a sentence of its own, and the deployment may not change them.

| Rule | |
|---|---|
| `stays` | **Nobody deletes** a vault, a store, the workspace with the logs, or the environment that the server's address and so every passkey belongs to: every one in the group, whatever its name or its tags, for whoever may change a thing may change its tags. Works from the first day. Not a lock: a lock would also keep the deployment from taking a right away, which it does for each part that is switched off |
| `rights` | In this group only the roles on [a list](../defence/roles.json) can be given: the ones our own templates and `owner.sh` use, and two to look with. **Nobody can be made Owner, Contributor or administrator, not even by the deployment.** It can still give a role that is on the list: the rule on the activity log tells of one that somebody else gives. **No alarm goes off when the deployment gives a role, even to itself**: it gives these roles in every run that was approved, and the two cannot be told apart |
| `noKeys` | Storage, queues, topics, models, the workspace and the registry take Azure's sign-in and no key |
| `shut` | Vaults and storage answer the server's own network, no file is public, a vault can be brought back, the server is asked over https. Not the store of `events`, known by its name (`purserfunc...`), which holds its program and no data, and whose plan can have no such fence |
| `inEurope` | Nothing is made outside the EU |

The last four **begin by only saying** what breaks them. They refuse it once Azure found nothing for a day and the owner types `yes` ([below](#switching-it-on)). On 1 January 2027 every template of this folder was held against them, and none breaks one.

## What comes back into Purser

A job, `purser-defence-look`, asks the three at 06:00 UTC and writes one small record. The server reads it and has no right of its own on Azure's management: what stands open is the last thing that a thief in the server should be able to ask for.

- **On the platform's page** (*Platform*, under Purser's own alarms): *Microsoft sees 0 open findings, looked at 06:00*, and the list behind it: each in the words of who found it, how bad, what kind of thing in plain words with its own name behind it, and since when. In Dutch for a Dutch reader, but for the names that Defender gives: those are Microsoft's, and only English here. Never which thing: the portal says that. For a platform admin alone (`GET /v1/admin/azure-findings`).
- **On the public page** [`/v1/azure`](about.md): the number and the time, and nothing about what it is.
- **By mail**: an alert and an incident at once, through `sentinel`. What is only not set well waits for the morning. And `needs-a-look` of [`monitor`](monitor.md) when nobody looked for a day.

**It says 0 only when somebody really looked.** Azure answers an empty list as well to somebody who may not read, and before it has looked. So the job also asks how much was looked at. When that is nothing, or one of the three does not answer, it is *not known*, and the line says so.

## What it costs

Azure's price list for swedencentral in euro, before tax, read on 1 January 2027 (prices.azure.com/api/retail/prices); 730 hours a month. Each plan of Defender costs nothing for its first 30 days ([its price page](https://azure.microsoft.com/pricing/details/defender-for-cloud/)).

| | A month |
|---|---|
| Defender for Resource Manager, for the subscription, 0.0065 an hour | 4.75 |
| Defender for Key Vault, 0.0003 an hour for each vault; two with `vault` on | 0.22 to 0.44 |
| The images: 0.272 for each one the first time. A deployment makes two; twenty in a month are ten deployments | 0 to 5.44 |
| Azure Backup, with `backup` on: 12.19 for the account, and the data, 0.10 for 10,000 files written, 14 days of copies in two regions | 12.19 to about 13 |
| The rules of Azure Policy, the activity log in the workspace, Defender's free part and its alerts there, the job, the mail about Azure's faults | 0 |
| **Together** | **5 to 24** |
| And [`sentinel`](sentinel.md), which comes along | 0 to 26 |

The registry's log is counted with the rest of the workspace: a few kilobytes a deployment.

## What it does not protect

- **It sees Azure, not Purser.** Whether an invoice is a forgery, who signs and what is paid is Purser's own to guard. None of this is asked before a payment.
- **No eyes in the container.** Defender has none for Container Apps: what a thief does inside the running server is not seen by it. Microsoft's page calls it [posture only](https://learn.microsoft.com/azure/defender-for-cloud/posture-for-serverless-containers) (1 July 2026).
- **The owner of the subscription can switch all of it off**, and so can whoever has his sign-in. That is why [what is free for that account](#for-the-owners-own-account) comes first.
- **It sees this one group.** What Defender advises about the subscription itself or the directory, such as a second step for its owners, is in the portal and not in Purser's count.
- **It is late.** Defender looks at a change within hours, Policy within half an hour, the morning's look once a day. An alert is there within minutes, and its mail within half an hour.
- **An image that is older than 30 days** and was not fetched since is not looked at again. A new version of the server puts that right.
- **The copy apart is a copy of the backups**: with a backup that is not good it has one that is not good. And the lock on it is not the last one: see [below](#the-copy-out-of-reach).
- The `management` rule rings for the owner too. *Was it you?* is then the right question, and closing the incident the answer.

## Switching it on

The parts `monitor` and, for the copy, `backup` are on before this. In the Cloud Shell of the portal (the button `>_` at the top; choose Bash):

```sh
curl -fsSLo owner.sh https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/infra/azure/owner.sh
bash owner.sh defence
```

1. It shows what would change in the subscription, says what it costs, and asks. Only the owner can do this, and the deployment cannot undo it: that is the point.
2. In GitHub, Settings, Environments, `azure`: add `defence` to the variable `AZURE_PARTS`. Nothing goes in the values. Without the copy of the backups: `"defence": { "outside": false }`.
3. Run **azure-deploy**, `new version`. Read what is shown before the second approval.
4. The next day after 06:00: the line is on the platform's page. The first day it can say that Microsoft has not looked yet.
5. Two days later `bash owner.sh defence` once more: it says what breaks the rules, and when nothing does it asks whether they should refuse from now on.

### If it stands in the way

| | |
|---|---|
| A run says `RequestDisallowedByPolicy` | A rule refused something. The portal, Policy, Compliance says which. For a new part with a role that was not on the list: `bash owner.sh defence` again, which brings the list up to date |
| Something has to be deleted, or the whole sandbox | `bash owner.sh defence off` takes the rules away, within some minutes, and the plans that cost money. It needs the owner, and nothing of Purser's |
| `owner.sh` is not at hand | Portal, *Policy*, *Assignments*, `purser-defence`, *Delete*. Azure lets a rule like `stays` never stop its own removal ([page of 4 December 2026](https://learn.microsoft.com/azure/governance/policy/concepts/effect-deny-action)) |
| The very first run refuses the vault for the copy | `"defence": { "outside": false }` in the values, and run again. The server that runs is not touched by a refusal |
| A run says that there is still a copy of the backups | Put `defence` back, or end the copy first: [the order](#switching-it-off) |

No rule reaches into what runs: a server that is there goes on, whatever a rule says. A rule can only refuse a change.

## Switching it off

**First the copy of the backups, where there is one, and in this order.** While it is there a run without `defence`, or with `"outside": false`, is refused before it changes anything: Azure does not let a store be told to keep its files to itself while it copies them elsewhere,
and a company is told how long what it erased can still be somewhere. That answer goes back from 65 days to 50 with the word, so the word goes last. In the portal:

1. The vault `purser-outside`, *Properties*, *Immutable vault*: off. Before that Azure does not delete a copy.
2. There, *Backup instances*, `the-backups`, *Stop backup*, and choose to delete its data. It can be brought back for 14 days, and then it is gone.
3. The storage account `purserblobs...`, *Object replication*: delete the rule, when one is left.

Then:

4. Put `"defence": { "outside": false }` in the values. From here on no new copy is made, and a `new version` runs as always. To end only the copy and keep the part, stop here.
5. **Wait 14 days**, until what was deleted cannot be brought back any more. Until then a run without `defence`, or without `backup`, is refused.
6. `bash owner.sh defence off`. It takes away the five rules and the three plans of Defender.
7. Take `defence` out of `AZURE_PARTS` and run `new version`. `sentinel` goes off with it unless it is named there itself: [its page](sentinel.md#switching-it-off) says what then still costs.
8. Delete the vault `purser-outside`. Empty it costs nothing.

### The copy out of reach

In the Backup vault `purser-outside`: each night at 04:37 UTC the container `backups` as it is then, kept 14 days, in Sweden Central and Sweden South. What is deleted there can be brought back for 14 days, and **nobody can switch that off or shorten it**, the owner neither. That a copy cannot be deleted before its day is switched on and not locked: the owner can take it off in the portal (*Properties*, *Immutable vault*), and can also lock it, for ever. Not in a sandbox.

**What it asks for in return.** Azure Backup copies into storage of Microsoft's own directory, so the storage account with the backups has to allow a copy to another directory (`allowCrossTenantReplication`), which it does not without this part. To make such a copy somebody needs the right to change the account, and with that right he could have allowed it himself. The fence of the account lets in this one vault and no other service. So with this on, what a company erased can still be in a copy for up to 65 days and not 50: its page *Your data* says so.

**To get it back**, by hand, never tried: make a new storage account in Sweden Central; in the portal, vault `purser-outside`, *Backup instances*, *Restore*, a day, *to another storage account* (Azure restores it nowhere else), the container `backups`. Then go on with [after a loss](backup.md#after-a-loss). What is in it is encrypted with the server's keys, so without the vaults it is of no use: they are kept from deletion by `stays` and by 30 and 90 days of their own.

## For the owner's own account

None of this needs a licence, and it protects more than all the rest: whoever is the owner can do everything.

1. [Security defaults](https://learn.microsoft.com/entra/fundamentals/security-defaults): entra.microsoft.com, *Overview*, *Properties*, *Manage security defaults*: on. Then everybody in the directory needs a second step.
2. A passkey for that account (*My sign-ins*, *Security info*), and a second one somewhere else.
3. Nobody else with *Owner* on the subscription: Subscriptions, *Access control*, *Role assignments*.

## What was weighed, and left

Prices as above, or from the page that is named; all read on 1 January 2027.

| | Why not now |
|---|---|
| Defender CSPM, the paid part (4.82 a month for each store, database and pair of container apps; here about 20) | Later. It draws the way from one weakness to the next. With one server and two vaults that way is short, and the images are looked at without it |
| Defender for Storage on the other stores (9.20 each) | Later. One subnet reaches them, and the drop of `mail`, which strangers fill, has it already |
| Defender for AI (0.0008 for 1,000 tokens) | Later, with `readers`: it hears what a model is asked, and the register of third parties has no row for that yet. [`shield`](shield.md) looks at the invoice's own text |
| Defender for Databases (14.07 a server) | Only with the database of `auditCopy`, and that is a small one that one subnet reaches |
| Defender for Servers, for App Service, for Kubernetes | There is no such thing here |
| Private endpoints (about 7 each, and a zone) | No gain for these: a store and a vault already answer one subnet alone. For the environment itself it is about 67 |
| Network security perimeter | Azure Backup [does not work](https://learn.microsoft.com/azure/backup/blob-backup-support-matrix) with a store that is in one, and the fences are there |
| A lock on each thing | `stays` does it without keeping the deployment from taking rights away |
| Keys of our own for the disks (CMK) | Later. It adds a way to lose everything, one key, against somebody inside Microsoft. What is secret in the ledgers is encrypted by Purser itself, with keys that lie wrapped in an HSM |
| A lock on the immutable files | Cannot be undone, for anybody. With a real customer, yes |
| Managed HSM (about 2,200 a month) | `vault` has a key in an HSM for 4.60 |
| Confidential containers | Later, and for a proof to others, not for a guard here |
| Web application firewall, Front Door (from about 33), DDoS protection (about 185 an address) | Later, with customers. Azure's own protection of its network is on for everybody |
| Conditional access, a right that is asked for each time (PIM), reviews of who may what | Entra ID P1 and P2, [7 and 10 US dollars](https://www.microsoft.com/security/business/microsoft-entra-pricing) a user. For one owner the free second step does most of it. With a second person: yes |
| Protection of the deployment's own identity (Workload ID) | 3 US dollars a month. It has no password to steal: GitHub proves each run. The `management` rule looks at what it does |
| Purview | For a company with many documents and people. Purser keeps its data in its own ledgers |
| A network security group on the subnet | Later. It could close odd ways out, and a mistake in it takes the server's disk away. First on a second environment |

## Not proven

- **All of it on Azure.** The templates pass Microsoft's own compiler (Bicep 0.50). Whether Azure takes each one shows in the what-if, and what it then does only after it ran.
- That Azure Resource Graph shows Defender's and Policy's findings to an identity with only the small role *Purser reads findings*. If not, the line says *not known*.
- That an alert of Defender comes into the workspace and becomes an incident. Microsoft has a button for it: Defender for Cloud, *Security alerts*, *Sample alerts*.
- That Azure Backup copies out of a container whose files cannot be changed, through the fence that names its vault. Its pages do not say that it cannot. *Backup instances* shows it the next morning.
- That Azure Policy knows the workspace's switch for keys by the name that `noKeys` has for it (`Microsoft.OperationalInsights/workspaces/features.disableLocalAuth`). One of Microsoft's own policies uses it; if Azure does not take it, `bash owner.sh defence` stops and says so.
- That Azure's management lists what was deleted from a Backup vault, and for 14 days, as the run that looks for it counts on.
- That the names in the activity log are the ones the rule looks for, above all for asking for the server's keys.
- That the foundation can be applied again after Azure Backup put its own rule on the storage account.
- What it costs. The first bill is the check on that.

## Sources

learn.microsoft.com, read on 1 January 2027: Defender for Cloud (CSPM, 21 December 2026; Resource Manager, 5 December; images, 9 October; serverless containers, 1 July), Azure Policy (`denyAction`, 4 December), Azure Backup for blobs (support matrix, 27 October; configure, 23 October; troubleshoot, 19 August), trusted services of Azure Storage (25 November),
built-in roles and the permissions of Microsoft.Security, Microsoft.PolicyInsights and Microsoft.SecurityInsights (26 November), Microsoft Sentinel's billing (5 December) and its list of incidents (14 July), the tables AzureActivity, SecurityAlert and ContainerRegistryRepositoryEvents. Microsoft's own policies for the plans and their names: github.com/Azure/azure-policy, the same day.
