# The Azure sandbox: a second Purser Cloud, apart from the live one

**A sandbox with test money.** Made-up companies and invoices, only the simulated bank, no customer. It shares nothing with Purser Cloud
on Cloudflare: other keys, another address, another database, and passkeys made at one do not work at the other. The program is the
[Node host](node-host.md). The templates are in `infra/azure/`, and one workflow, `.github/workflows/azure-deploy.yml`, applies them by hand.

**State on 31 December 2026: the server runs on Azure since 30 December, now with eight parts on: `vault`, `monitor`, `backup`, `mail`, `m365`, `events`, `shield` and `about`.** It first started in [run 8](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52771633245); [run 10](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52833055486) put a new version in its place
with the first two, and [run 12](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52838275336) with the third. [Run 14](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52942176793) put five more beside them. Each time it answered over https as the commit that was deployed. **That is all that the logs show.** By our own word, since no log can say it: no invoice came through `mail`, no alarm rang, and nothing ran in a real Microsoft 365.
The other parts are written and tested against stand-ins. Two runs were refused by Azure and left the running server alone: [run 11](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52835627848) (no room in the region for the database of `auditCopy`) and [run 13](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52852929692) (two faults in the templates, repaired since, and
a refusal that Azure calls `RequestDisallowedByAzure`). Run 14 showed what that one was: the bot of `teams`, which this subscription may not make in West Europe. It was left out and the rest went on; `teams@global` is [the way round it](../infra/azure/services/teams.md#when-azure-refuses-the-bot-in-west-europe), and that was not tried on Azure yet. What the runs showed, and what they did not, is [at the end](#not-proven-until-it-has-run).

**In this page:** [the parts, their prices and their switches](#the-parts) · [what it costs](#what-it-costs-a-month) · [to deploy](#to-deploy) · [keys](#keys) ·
[what is not protected](#what-is-not-protected) · [to stop](#to-stop-and-to-remove-everything)

## What runs where

Everything is in one resource group, `purser-azure`, in Sweden Central. This is without any part; the [parts](#the-parts) add to it, and of the ledger of `evidence` Microsoft keeps a copy in Sweden South.

| Piece | What it is | Who reaches it |
|---|---|---|
| Container App `purser` | The server: one container, 1 vCPU and 2 GiB, never two | The internet over https, or only the ranges in `AZURE_ALLOWED_RANGES` |
| Four jobs | The keys, the check of the share, the first start, and a new server's look at its settings before the old one is stopped. They do nothing until the workflow starts them | Nobody |
| File share `ledgers` | NFS 4.1 on SSD, 32 GiB: the ledgers, the cloud's database, the documents | One subnet |
| Blob containers `lease`, `backups` | The lease that says which server may write; the place for backups, which the part `backup` writes | One subnet, with the server's identity |
| Key Vault | The six keys, each at a fixed version, and the hashes of the admin's keys | One subnet, with the server's identity |
| Container Registry | The images, used by digest | The internet, with a sign-in of Azure's; there is no anonymous pull |
| Log Analytics | What the server says, and who read which key; 30 days | Who has a role on it |
| Network `purser-network` | One subnet for the containers; room for more | |
| Two identities | The server's reads keys and holds the lease. The setup's makes keys, and only one job has it | |

Azure keeps the public addresses and the load balancer of the environment in a resource group of its own, whose name begins with `ME_`.

## The parts

Beside the server there are twenty-two parts. **All are off.** The first start then makes the smallest and cheapest sandbox. Each one is on when its name is in one list, and only there.

| | Part | What it is for | Euro a month | By hand |
|---|---|---|---|---|
| 1 | [`vault`](../infra/azure/services/vault.md) | The server's six keys lie wrapped by a key in an HSM | 4.6 | Nothing. But decide before the first start: later it is worth less |
| 2 | [`monitor`](../infra/azure/services/monitor.md) | E-mail when a payment hangs, a ledger is refused, or the server is down; the security log kept outside it; and a picture in the portal of how Purser stands | 16 | Nothing. Choose who gets the e-mails and the month's budget |
| 3 | [`sentinel`](../infra/azure/services/sentinel.md) | Microsoft Sentinel reads that security log for what no single line says, and makes one incident of it with what to do. It tells and stops nothing | 0 to 26 | Nothing. Needs `monitor`. The first 31 days cost nothing |
| 4 | [`backup`](../infra/azure/services/backup.md) | Every night a copy of the ledgers and the documents, which nobody can change for two weeks; once a week the newest one is tried out | 0 to 2 | Nothing. Read once what a person does [after a loss](../infra/azure/services/backup.md#after-a-loss): no command does it |
| 5 | [`defence`](../infra/azure/services/defence.md) | Microsoft's own security services watch the sandbox: Defender for Cloud, five rules of Azure Policy, a copy of the backups out of everybody's reach. What they find is in Purser every morning. It brings `sentinel` with it | 5 to 24 | Before the run `bash owner.sh defence`: it shows what would change, and asks. Two days later once more. [What each piece protects against](#what-microsofts-security-adds) |
| 6 | [`mail`](../infra/azure/services/mail.md) | Invoices from a mail put in a container, after a virus scan | 18 to 22 | First a small role on the whole subscription, with the commands on its page. |
| 7 | [`m365`](../infra/azure/services/m365.md) | Invoices from an Outlook folder; paid ones with their proof, and the month in Excel, in OneDrive or SharePoint | 0, and a Microsoft 365 licence at Microsoft, 7.00 US dollars a user | A Microsoft 365 directory of Purser's own, a registration in Entra, and its secret in the vault. For SharePoint, the site's permission |
| 8 | [`events`](../infra/azure/services/events.md) | Hears of a new Outlook mail within minutes instead of asking for it | 0 to 1 | A secret word in the vault. After the run, put the function's package in place |
| 9 | [`teams`](../infra/azure/services/teams.md) | In Teams, Outlook and Microsoft 365: what waits for you, one message for each payment, and beside a mail a button that hands in its invoice. It approves nothing | 0, and the same Microsoft 365 licence | A second registration in Entra and its secret in the vault. After the run, make the package and upload it in Teams |
| 10 | [`copilot`](../infra/azure/services/copilot.md) | Ask Microsoft 365 Copilot how the invoices stand. It only reads | 0, and perhaps a Copilot licence at Microsoft, 18.20 a user | Nothing in Azure. After the run, a client at Purser, a registration at Microsoft, the package |
| 11 | [`readers`](../infra/azure/services/readers.md) | Two AI models of Azure read what comes in as an invoice, in Claude's place. A scan waits for a person until their way of reading one was measured | 0, and by use: 0.01 a scanned page, and what each model asks for its tokens | Choose two models. They read the text of made-up companies' invoices. Not a scan, and the agents do not decide with them: each of those waits for its measurement |
| 12 | [`ask`](../infra/azure/services/ask.md) | A person asks Purser about the books, and a model of Azure looks it up. It can only read | 0, and by use: about 0.02 a question, and never more than the day's most that you choose | Choose a model. **It asks none yet**: an evaluation comes first. Until then code answers |
| 13 | [`speech`](../infra/azure/services/speech.md) | A person holds a button and asks out loud, or has read out what waits today. No voice approves anything | 0, and by use: 0.33 for an hour of speech and 0.01 for a minute read out, and never more than the day's most | Nothing. **No voice goes there yet**: the owner says yes to that apart |
| 14 | [`shield`](../infra/azure/services/shield.md) | A second check of an invoice's text, for orders to the software that reads it. It can only hold an invoice | 0, and by use: 0.34 for 1,000 records of 1,000 characters | Nothing. Name the made-up companies first: of any other nothing is sent, and the invoice waits. No person read Microsoft's terms for it, software did ([what stays open](../infra/azure/services/shield.md#what-was-read-and-where)) |
| 15 | [`translate`](../infra/azure/services/translate.md) | An invoice in Finnish, Polish or Greek beside itself in the reader's own language. To read, and for nothing else | 0, and by use: 9.12 for a million characters, and never more in a day than you say | **Cannot be switched on yet**: the owner first accepts [what Microsoft's pages leave open](../infra/azure/services/translate.md#what-stands-in-the-way). Then nothing |
| 16 | [`fraudlab`](../infra/azure/services/fraudLab.md) | Every night made-up forged invoices attack the sandbox, and a page says how many got through | 0 to 1 | A company made for it alone, and that company's key in the vault |
| 17 | [`about`](../infra/azure/services/about.md) | A public page that says what runs here, and when each part last gave a sign of life | 0 | Nothing. It is for whoever has the address: `/v1/azure`, and `/v1/azure?lang=nl` in Dutch |
| 18 | [`live`](../infra/azure/services/live.md) | On that page a visitor sends a made-up invoice, forged or honest, through this very sandbox and sees what stops it | 0 to 1 | A company made for it alone, named as made up, with room for its invoices in a month. It needs `about` |
| 19 | [`openCompany`](../infra/azure/services/openCompany.md) | At the head of that page a made-up company does its own administration: some twelve made-up invoices a day, a few of them forged, and every one on the wall with what became of it | 0 to 1 | A company made for it alone, named as made up, with six suppliers on file and a limit that its owner signs. It needs `about` |
| 20 | [`load`](../infra/azure/services/load.md) | Made-up invoices by the hundred while this server is started again, and at the end the same count. Only when the owner starts it | 9.12 | A company made for it alone and that company's key in the vault: `bash owner.sh load` says how, and is also what starts it |
| 21 | [`auditCopy`](../infra/azure/services/auditCopy.md) | A second copy of each audit log, in files that only grow, or in a small database. A ledger older than the copy pays nothing, and while the copy does not answer nobody is paid | 0 to 17.66 | Before the run a small role, with `bash owner.sh ready`. Nothing for a database, but that costs 17.66 and Azure may have none left. Know first what it does when it is away ([below](#what-a-part-cannot-do)) |
| 22 | [`evidence`](../infra/azure/services/evidence.md) | A hash of each paid payment in a ledger where no line can be changed afterwards, not by Purser either. It costs more than four times any other part | 107 to 108 | **117.68 US dollars a month, also with nothing in it: so it is the last.** [What you have without it](#without-the-ledger-of-proofs). A person or a group in Entra that administers it. Perhaps an owner of the subscription has to make it, not the run |
The backup's was read on 30 December, and so was that of the copy's files; the one of `defence` on 1 January 2027. The ledger's was too, in dollars alone. In euro it is worked out here, at the rate that the same list has for the copy's database (17.66 euro, 19.41 dollars).

**The order** is the order of the table. The vault first, since it is best on before any key exists. Then the monitor, so that whatever goes wrong with the next one is heard of. Then the backup, before there is much to lose, and Microsoft's own eyes on all of it (`defence`). Then one at a time, each tried
before the next. `events` needs `mail` (its queues) and `m365` (its mailboxes), and `sentinel` needs `monitor` (its table); `defence` needs both of those: naming it is enough for `sentinel`. No other needs another. The readers and the shield late: they change who reads every invoice, and what is held. The fraud lab measures
the sandbox as it is in that night, so it is also right to have it on before those two, and to look at its page after each.
The page about the sandbox needs none of the others and can be on from the first day: it says what is on, and what is off.
What a visitor can send from it comes after the lab: that one has shown by then what the checks do here.
The copy of the audit logs late, since from then on nobody is paid while it is away: first everything that pays should run. The ledger of proofs last, for its price.

**Purser itself sends no e-mail from this sandbox.** A way out through Azure Communication Services was looked at and left: Microsoft ends that service on 30 September 2028 ([its guide](https://learn.microsoft.com/azure/communication-services/acs-retirement-and-breaking-changes-guide), page of 9 December 2026, read on 31 December 2026).

### What Microsoft's security adds

With `defence`, and with what other parts switched on already. One line each; [its page](../infra/azure/services/defence.md) has the price, the source and what was left off.

| What | Protects against | With |
|---|---|---|
| Defender for Resource Manager | Somebody with a stolen sign-in who goes through Azure | `defence` |
| Defender for Key Vault | The server's keys being read by somebody, or in a way, that is not usual | `defence` |
| Defender, the images | A hole in a package that becomes known after the image was built | `defence` |
| Defender for Cloud, the free part | Something in Azure that is not set as Microsoft advises | `defence` |
| Defender for Storage | A virus in a mail that a stranger sends | `mail` |
| Azure Policy, five rules | A vault or a store that is deleted; an administrator that nobody asked for; a key, an open door, a place outside the EU | `defence` |
| Azure Backup | Whoever can manage the sandbox and destroys it with its backups, and the loss of a data centre | `defence` with `backup` |
| Microsoft Sentinel | What no single line of a log says: a right passkey after many wrong ones, one person in two countries; and with `defence` also what is seldom done in Azure, and an image from a stranger | `sentinel` |
| Azure Monitor | A payment that hangs, a server that is down, and not hearing of it | `monitor` |
| Files that nobody can change for two weeks | A backup, a night's record or the copy of the log that is rewritten | `backup`, `fraudlab`, `auditCopy` |
| Azure AI Content Safety | An order in an invoice to the software that reads it | `shield` |
| A key in an HSM | Somebody who reads the vault, and has then only keys that are locked | `vault` |
| No keys and no passwords between services, one subnet that reaches the stores and the vaults | A key that is copied; a store that is asked from elsewhere | always |

None of them approves or pays, and only `shield` and the copy of the log can hold something back. What Microsoft finds is in Purser as one line, *Microsoft sees 0 open findings, looked at 06:00*, with the list behind it for a platform admin, and as a number on the public page.

### Without the ledger of proofs

It costs more than four times any other part. Leave it off until somebody outside, an auditor for example, asks for a proof that does not rest on Purser's word. Without it you have:

- the passkey's signature over the exact terms of each payment above the limit, and a [dossier](dossier.md) of each payment that carries the company's signature and that anyone with the company's key checks on a computer of their own;
- the audit log as a chain of hashes, with signed checkpoints;
- with `auditCopy`, the hashes of that log in a place where the server can only add. A log that was rewritten or put back on the server's disk is found, and pays nothing.

What only the ledger adds: whoever runs Purser holds its keys and its books, and could write a new past and sign it. With `auditCopy` they would also have to change the copy, and whoever manages the sandbox can take away what keeps it from being changed. A line in the
ledger they cannot change; they can only delete it whole. It is paid for by the hour for as long as it is there, and deleting it deletes every proof in it.

### Switching a part on

In GitHub: Settings, Environments, `azure`.

1. Do what stands under "By hand" and comes before the run; the part's page has the steps. What only the subscription's owner can do in Azure is in one script, for the Cloud Shell of the portal (the button `>_` at the top; choose Bash):

   ```sh
   curl -fsSLo owner.sh https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/infra/azure/owner.sh
   bash owner.sh look
   bash owner.sh ready
   bash owner.sh values
   ```

   `look` changes nothing and says what this subscription may have. `ready` switches on the kinds of service, makes the role with which the server may add to the files of `auditCopy` and nothing more, and gives the deployment the one right that `mail` needs. `values` asks a few things and prints the whole of `AZURE_PARTS_VALUES`: what the server was given before stays, and for `readers` it chooses two models that this subscription may have inside the EU, with Microsoft's own prices. Give it again after each step below.
   `bash owner.sh count` changes nothing and says what each service cost in the last year, and which of them reached one dollar. `bash owner.sh stage` is for `fraudlab` and `live`: it says what to press for their two made-up companies and puts the lab's key in the vault. `bash owner.sh measure`, once `readers` is on, has its two models read made-up invoices for no more than you say, and once `ask` is on its model answer questions about a made-up company. `bash owner.sh measure scans` does the same for pictures, and `bash owner.sh measure agents` for the three that decide. These spend your own money, after a typed yes, and leave a record to download ([readers.md](../infra/azure/services/readers.md#what-is-on-and-what-stands-in-the-way)). `bash owner.sh register m365` and `register teams` make the two registrations in the subscription's own directory; `register copilot` prints what to fill in at Microsoft for that one.
   `bash owner.sh package teams` and `package copilot <id>` make the files to put in Teams (the first one also has the button for Outlook, Word, Excel and PowerPoint), and `package events` puts the code of `events` on its function; for these it fetches this repository and installs its packages by the lock file. `bash owner.sh word` makes the
   word of `events`, and `bash owner.sh secret <name>` puts one of the other secrets below in the vault. Each may be given again. Tried on a stand-in for Azure only (`test/azure-owner*.test.ts`).
2. Environment **variable** `AZURE_PARTS`: the names, with a space between them, such as `vault monitor`. Not there, or empty: none is on.
3. Environment **secret** `AZURE_PARTS_VALUES`: what the parts have to be told, as one piece of JSON. It is a secret because it names people and directories; no key and no password belongs in it.
   Only what is for a part that is on counts. All that can be in it, with made-up values:

   ```json
   {
     "companies": ["bakery-test", "fraud-lab", "live-stage", "open-company", "load-test"],
     "vault": { "keys": ["settings-1"] },
     "defence": { "outside": true },
     "monitor": { "tell": "owner@example.test", "budgetAMonth": 300, "budgetFrom": "2027-01-01" },
     "mail": { "droppers": ["<object id>"], "dropFrom": ["203.0.113.7"], "domain": "mail.invalid" },
     "m365": { "directory": "<tenant id>", "clientId": "<application id>", "proof": "secret" },
     "events": { "stateDigests": ["<SHA-256 of the word>"], "alwaysReady": 0 },
     "teams": { "directory": "<tenant id>", "clientId": "<application id>", "proof": "secret", "messages": true },
     "readers": { "read": { "...": "" }, "review": { "...": "" }, "usdPer1000Pages": 10, "scan": "review review", "deploymentType": "DataZoneStandard", "from": [], "evaluator": "" },
     "translate": { "characters": 200000, "costCents": 200 },
     "ask": { "model": { "...": "" }, "dayUsd": 1, "deploymentType": "DataZoneStandard" },
     "speech": { "region": "swedencentral", "dayCents": 100, "openNetwork": false },
     "fraudlab": { "company": "fraud-lab", "invoices": 20, "costCents": 0 },
     "live": { "company": "live-stage", "day": 40 },
     "openCompany": { "company": "open-company", "day": 12 },
     "auditCopy": { "store": "file" },
     "evidence": { "administrator": "<object id>" }
   }
   ```

   In `dropFrom` and `from` one address stands as it is, without `/32`: Azure Storage takes no range smaller than `/30` there (`AZURE_ALLOWED_RANGES` is the other way round).

   `companies` is no part. It names the companies of this sandbox that are **made up**, by their short names. Only those take invoices in by mail, from Outlook or by upload, and only when they were made as a sandbox
   company, which takes test account numbers alone. Any other company is refused: Microsoft keeps the data here, and no agreement of Purser's with a real company says so.
   **Two things in Purser itself, once per company, or a mailed invoice does not get to its payment.** Make it with *pilot* on when the readers are on: they read 100 invoices and for 25 US dollars for a pilot company, and for
   any other company here 40 invoices and for 5 US dollars, counted over all time; after that the parser reads. And give it a channel for confirmations under Alerts, such as a channel in its own Teams: every signature is confirmed outside the page, and where no confirmation arrives, the payment is
   held until a person lets it go. A new channel hears nothing for its first day. Purser's own messages in Teams (`teams`) do not count as that.
4. Run **azure-deploy**, `new version`. After the first approval it shows which parts are on, what each costs and the sum, and what would change. Read that. The second approval makes the parts, while the
   server that runs still runs, and then changes the server. What you approved is what is made: when the list or the values were changed in between, the run stops.

A name or a value that is not right stops the run before anything is asked of Azure, and says which one, without repeating it: the run asks no less than the server and the templates do (`test/azure-parts-values.test.ts`).
Two things only the server can see: what lies in the vault under a secret's name, where Entra's id of a secret is easily taken for the secret itself; and, once the readers may be asked, whether one could cost more than one action may
spend. So **before the server that runs is stopped, the new one looks at its settings and its keys**: the job `purser-settings-check`, with its image, its settings and its identity, and without ledgers or a lease. With a part that is half
set or wrong it ends there, the run is red, and the old server goes on. What was wrong is in the log a few minutes later, by name and never by value (`ContainerAppConsoleLogs | where JobName == "purser-settings-check"`). It cannot see
whether Microsoft still takes a secret that has the right form, and it does not look at `fraud-lab-key`, which only the lab's own job is given.

**A secret goes into the vault by hand**, and nowhere else: `m365-client-secret`, `teams-client-secret`, `azure-events-state`, `fraud-lab-key`, `load-test-key`. The vault answers one subnet only. `owner.sh` lets the Cloud Shell in for the moment that takes, and shuts it again. Or in the portal: at the vault under Networking, let your own
address in; under Access control give yourself Key Vault Secrets Officer; add the secret; take both away again. The next deployment closes the network again in any case. So these five parts cannot be on at the very first start, when there is no vault yet.

**Several at once.** A part that Azure does not make is left out, with those that need it: the others go on, the new server starts without it, and the run ends red and names it. Two things still stop the run before the old server is
touched: a part that is on in the server there is now, since that server may be guarded by it, and a failure for which Azure does not name the part. Tried on a stand-in only (`test/azure-parts.test.ts`).

### Switching a part off

Take its name out of `AZURE_PARTS` and run `new version`. The new server is not given its settings, so it asks nothing of it any more, and the run takes the server's rights for it away. **What was made for it stays, and goes on
costing money**: Azure deletes nothing by itself, and this deployment does not either, with one exception: the lab's nightly job, which would go on attacking the sandbox, and what its own identity may do. The next what-if names what is left.
**Two rights stay, because the service itself keeps them and no role of Azure's changes them:** the server's to read and add rows in the database of `auditCopy`, where it was kept in one (in its files the right is taken away), and its right to add entries in the ledger of `evidence`. The server is not given their
addresses any more and asks neither; the rights end when the service is deleted. For `evidence` that also deletes every proof, for good: read [its page](../infra/azure/services/evidence.md#switching-it-off) first. Each part's page says under "Switching it off" what to delete in the portal. **`defence` is not dropped while there is a copy of the backups at Azure Backup**: the run refuses, and says [what comes first](../infra/azure/services/defence.md#switching-it-off). The vault is the exception: take the wrapping off
first, as [its page](../infra/azure/services/vault.md) says, or no server starts again.

### What a part cannot do

- **Approve or pay.** No message in Teams, no mail, no answer in Copilot, no reader, no shield, no copy and no ledger does. Above its limit a payment needs the CFO's passkey in Purser, whatever is on.
- **Take the server down when it fails.** One that does not answer says so in the log and is tried again; one that does not start is said (`azure_part_not_started`) and the server goes on without it. Copilot is the one
  exception: its part only takes rights away from a token, so without it the server does not start. Tried with each part failing in turn, on stand-ins: `test/azure-whole-walk.test.ts`.
  The copy of the audit logs is asked by the engines and not at the start: when it is away the server serves, and pays nothing.
- **Pay on when it is not known whether the records are the newest.** That is `auditCopy`, the one part whose silence stops payments, of every company. Nothing is planned then; a payment that was signed stays approved, and a person tries it again once
  the copy answers. If it falls silent only after the payment began, right before the bank, that payment is over and needs a new signature. Reading, checking, signing and rejecting go on. A ledger that is older than the copy pays nothing until a
  person has compared it with the bank ([after a restore](../infra/azure/services/auditCopy.md#after-a-restore)).
- **Make a payment wait for the ledger of proofs.** `evidence` hears of a payment after it was paid. What it did not take in is written when it answers again.
- **End a hold.** The shield can add one and never takes one away, and when it says nothing the invoice waits for a person.
- **Hold up a stop.** All of them together have the ten seconds that requests have; then the engines have twelve to finish a payment. Azure gives sixty.

## What it costs a month

List prices in euro for Sweden Central, before VAT, read on 29 December 2026 from Microsoft's
[retail price list](https://prices.azure.com/api/retail/prices); 730 hours a month. An estimate, not a bill.

| Piece | A month | How |
|---|---|---|
| Container App, always on | 20 to 67 | Idle price when it does nothing (below 0.01 vCPU and 1,000 bytes a second), full price for every second it does not; after the [free part](https://learn.microsoft.com/azure/container-apps/billing). A server that keeps a lease and a clock may not count as idle: expect the upper end |
| Load balancer and two public addresses | 23.40 | [Comes with an environment in a network of its own](https://learn.microsoft.com/azure/container-apps/custom-virtual-networks#managed-resources): 16.60 and 2 × 3.40 |
| File share | 4.20 | 32 GiB, the smallest; [3,000 operations and 100 MiB a second are included](https://azure.microsoft.com/pricing/details/storage/files/) |
| Container Registry, Basic | 4.60 | 10 GB included. The last five images of each kind stay; a deployment removes older ones that nothing names any more |
| Blob Storage, Key Vault | below 0.50 | A few thousand small calls a day |
| Log Analytics | 0 | Cut off at 0.16 GB a day, within the 5 GB a month that are free |
| Network, identities, jobs | below 0.20 | The jobs run for minutes |
| **Together** | **about 53 to 100** | |

Three switches of Container Apps each add about 67 euro a month and are left off: a dedicated profile, a private endpoint on the environment,
and a planned maintenance window.

## To deploy

Once, before the first run, in Azure. Only the owner of the subscription can do these two; the deployment has rights on one group and no more:

1. **The kinds of service it uses are switched on**, those of every part too, with one command in the Cloud Shell of the portal. It costs nothing, may be run again, and takes some minutes:

   ```sh
   for p in App BotService CognitiveServices ConfidentialLedger Consumption ContainerRegistry ContainerService DBforPostgreSQL DataProtection EventGrid Insights KeyVault LoadTestService ManagedIdentity Network OperationalInsights PolicyInsights ResourceGraph Security SecurityInsights ServiceBus Storage Web; do az provider register --namespace "Microsoft.$p" --wait; done
   ```

   `Microsoft.ContainerService` is easily missed: no template names it, but Microsoft's own steps for an environment in a network of one's own
   [register it](https://learn.microsoft.com/azure/container-apps/vnet-custom).
2. **The app `purser-github` has two roles on `purser-azure`**: Contributor, to build, and Role Based Access Control Administrator, to give the
   two identities theirs. In the Cloud Shell of the portal (the button `>_` at the top; choose Bash); what is there already stays as it is:

   ```sh
   GROUP=$(az group show --name purser-azure --query id -o tsv)
   APP=$(az ad sp list --display-name purser-github --query "[?displayName=='purser-github'].id" -o tsv)
   az role assignment create --role "Contributor" --scope "$GROUP" --assignee-object-id "$APP" --assignee-principal-type ServicePrincipal
   az role assignment create --role "Role Based Access Control Administrator" --scope "$GROUP" --assignee-object-id "$APP" --assignee-principal-type ServicePrincipal
   ```

   **The second one without a condition.** The portal offers one ("only selected roles, to selected principals"), but the two identities do not exist yet, so nobody can select them, and Azure would refuse the foundation halfway:
   after both approvals, with pieces of it made and paid for. Then run **azure-check** in GitHub (Actions): it is red, and says which, when a role is missing or has a condition. It has one? Take that one away, and give the last
   command above again:

   ```sh
   GROUP=$(az group show --name purser-azure --query id -o tsv)
   APP=$(az ad sp list --display-name purser-github --query "[?displayName=='purser-github'].id" -o tsv)
   az role assignment delete --role "Role Based Access Control Administrator" --scope "$GROUP" --assignee "$APP"
   ```

   **What that role means:** whoever may deploy could give any role on this one group, to anybody. The approval in the environment `azure` stands in front of it. With [`defence`](../infra/azure/services/defence.md#the-five-rules) on, and its rules refusing, only the roles on a list, and none that administers.

Then in GitHub (Settings, Environments, `azure`):

1. `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` are there already (`azure-check` uses them).
2. Run `npm run cloud:admin-key` on your own machine. Keep the key it shows. Put the *entry* it prints, with `serial:1` in front, in the
   environment secret `AZURE_ADMIN_KEYS`. It holds hashes; an admin's key itself is refused. Without it nobody can make a company.
3. If only you should reach it: your address range, as `203.0.113.7/32`, in the environment secret `AZURE_ALLOWED_RANGES`.
   Not together with the part `copilot`: Copilot asks from Microsoft's own addresses, and the run refuses the two at once.
4. If the server's keys should be wrapped in an HSM, and that is best decided now: `vault` in the variable `AZURE_PARTS` ([the parts](#the-parts)).

Then Actions, **azure-deploy**, Run workflow, on `main`:

| What to do | What happens |
|---|---|
| `first start` | Once. Builds; shows what would change; then foundation, keys, the check of the share, the data folder, the server |
| `new version` | Builds; shows what would change; foundation; stops the server that runs, sees that it is gone, starts the new one, asks for its health. Refused before a first start got as far as the data folder |
| `check the share` | Renews the setup jobs and runs the check, nothing else. The server may run beside it: it has a folder and a lease of its own |
| `stop the server` | Stops it, and a deployment of one that Azure is still at, and keeps everything. It waits behind no other run, only for your approval |

**To stop in a hurry: first cancel the run that is under way or waiting, then choose `stop the server`.** Cancelling a run in GitHub does not
cancel what it already asked of Azure; the stop does that. But a run that was not cancelled can still start a server after the stop.

You approve twice: before the what-if, which changes nothing, and after you have read it. The server is away for a minute or more during a
new version. That is on purpose: two servers on one set of ledgers is the worst that can happen to them.

Before the very first start there is nothing to compare with, so the what-if lists what the templates make instead.

If the first start breaks off, start it again: what was made is kept, and a data folder that is there is left as it is. **Leave `vault` in `AZURE_PARTS` as it was.** The six keys are made once: in plain without it, wrapped
with it, and the other way round no server takes them. When it was changed in between, the run says so before the approval. Made in plain and `vault` is on now: take it out, finish the first start, and then go
[the way in for keys that were in plain](../infra/azure/services/vault.md#rotation). Made wrapped and `vault` is off now: put it back. If Azure refused the
first server itself, for example because it could not read a key, choose `new version`. If that stops because the versions
of the server do not add up, delete the Container App in the portal and choose `new version` again: nothing ever ran in it.

One case has no button: the first start was cut off in the moment its files were made, and the server refuses the folder as not whole. **Only
if no company was ever made here**: delete the Container App if there is one, delete the file share `ledgers` in the portal, and choose
`first start` again. The share can be brought back for 14 days.

The address is in the portal: `purser-azure`, Container App `purser`, Application Url. It belongs to the environment. If the environment
is made anew, the address is another one, and every passkey made at the old one is of no use.

### When it is not healthy

The workflow is red and says so. The server before it stays stopped, and nothing is lost. What the new one said is in the workspace
`purser-logs` some minutes later:

```kusto
ContainerAppConsoleLogs | where TimeGenerated > ago(1h) | order by TimeGenerated desc | project TimeGenerated, Log
```

Going back to the version before is by hand, and was never tried: in the portal, deactivate the new revision, wait until it has no container,
then activate the old one. Its image is there for the last five versions. If the new version ran a migration it does not work: the old
program refuses a newer database, and then only a newer version helps.

## Keys

The six keys the server needs are drawn in a job inside Azure, 32 random bytes each, and put in Key Vault from there. They are never in
GitHub, in a log or on anybody's machine, and none is a copy of a live one.

- **None is ever replaced.** The job makes only what is not there. If a key is gone and there is data, or a deleted key can still be brought
  back, it stops: a new `OAUTH_TOKEN_KEY` or checkpoint key would make everything written before it unreadable.
- **The server keeps the versions it began with.** Another value put in the vault under the same name is not used, now or in a later deployment,
  and the workflow warns about it. One gap: if the Container App itself is deleted and made anew while the data stays, it takes the newest
  values, so look at the vault's versions before you do that.
- **Deleted keys can be brought back for 30 days**, and nobody can shorten that.

`AZURE_ADMIN_KEYS` is changed in GitHub: add or remove an entry, raise `serial:<n>`, deploy.

## Is the file share good enough?

SQLite is only as safe as the locks and the syncs of the disk under it, so no server starts on the share before `infra/azure/setup/shareCheck.ts`
has passed on it. From two containers at once, with the server's own code, it:

- kills a process that writes, 30 times at a random moment, and looks for every commit it had been told of;
- freezes a process that writes, 10 times, and has the other container copy its ledger and journal while it stands still. Every commit it had
  been told of has to be in the copy. A killed process would not do for this: when it ends its files are closed, and that sends whatever had not
  been sent. This check passed at first with a disk whose sync did nothing, for that reason;
- has one container hold a ledger open while the other asks for it, then kills the holder;
- freezes a server past its lease, has the other take the lease over, and wakes it up again;
- signs a payment with the real engine and stops the process at the bank, before and after the bank took it in. While it stands there the other
  container has to find the row as `SUBMITTING`. Then it is killed, and the other container finishes the payment: the bank is asked once.

If anything fails, it says at what, and the share gets no folder for the server. The run on GitHub shows those lines itself, some ten minutes
after the job failed; in the first hour and a half after the logs were set up Azure may keep none, and then the check has to run again. **Then the answer is a small virtual machine with a managed
disk**, about 35 euro a month (B2als v2 25.90, a P4 disk 5.30, an address 3.40), which has a local file system and one more machine to look
after. If both containers turned out to be on one machine, they
share its memory, and neither a missing sync nor a lock kept on that machine only would be seen: the check ends with 3, and does not count.
Run it again.

What it proves, on two machines: when the server is told that a commit is done, another machine can read it from the share, and a lock keeps
another machine out, for as long as both machines and the network work. What it cannot prove:

- **Power loss at Microsoft's side.** The other container reads what the share's servers have, not what is on their disks. That they keep what
  they have confirmed is Microsoft's promise for the service, three copies in one data centre, and not something seen here.
- **That it would catch a real client whose sync does nothing.** That was tried on a stand-in for one only (`test/azure-share-check.test.ts`):
  the kills pass there, and the frozen writer is caught.
- **A machine that vanishes.** A killed process gives its lock back at once. A machine that is gone does not: the share holds the lock until the
  machine's own lease on it is over. The next server is refused until then and is started again and again by Azure. Late, never double.
- **A rare fault.** Forty times is not a thousand. `check the share` can be run as often as you like.

## What is not protected

- **The ledgers cross Azure's network without TLS.** Container Apps [cannot mount NFS encrypted](https://learn.microsoft.com/azure/container-apps/storage-mounts). They stay
  inside one region, and only one subnet is let in; on the disk they are encrypted by Azure.
- **Who may deploy can read the keys.** With `defence` on it is told when somebody does. The role Contributor on the group can list a container app's secrets, and can start a program that prints
  them. GitHub's identity has that role: the approval in the environment `azure` is what stands in front of it, and so is your own account.
- **Both vaults let in Azure's own services besides the one subnet.** Azure's management makes and lists what is in them, and comes in that way. A service on [Microsoft's list](https://learn.microsoft.com/azure/key-vault/general/overview-vnet-service-endpoints#trusted-services)
  passes the fence, and still needs a role on the vault; the only roles there are those of the server, the setup jobs and the deployment.
- **The registry is on the internet.** A firewall for it needs the Premium registry, about 46 euro a month. It takes only a sign-in of Azure's.
- **A file that was damaged or deleted inside the share comes back only from a backup**, so only when the part `backup` is on, and then as it was at 02:37 UTC. A whole share that was deleted can be brought back for 14 days.
  A backup lies in the same data centre, unless `defence` is on too: then there is a copy in two. **A share or a folder that is put back to an earlier day pays again what was paid since**, unless `auditCopy` is on: then it pays nothing, and says why.
- **One data centre, one container.** No copy elsewhere, no standby. Azure moves the container when it likes; payments wait meanwhile.
- **No flood protection** and no second door in front of the admin's pages: [what the Node host does not guarantee](node-host.md#what-it-does-not-guarantee) holds here too.
- **Nobody is called when it is down, until the part `monitor` is on.** Above 0.16 GB of logs a day the rest of that day is not kept.
- **Whoever may change the environment `azure` in GitHub** can switch parts on and name who gets the e-mails. The what-if shows the parts before the second approval, not the values.
- **GitHub's public log.** It has the names of the steps, codes of errors and the images' digests. The addresses of the sandbox are masked, and
  Harden-Runner, which would show publicly which hosts a job reached, is told to report nothing for the jobs that sign in.
- **What it may call.** The container can reach the whole internet; the program itself refuses private addresses.
- **The container's own file system can be written to.** Container Apps has no switch for a read-only one. The program belongs to root, and the
  server does not run as root.

## To stop, and to remove everything

`stop the server` in the workflow stops the container's costs; the share, the addresses, the balancer and the registry go on, about 33 euro a month, and so do the parts that are on: with `evidence` that alone is over 100.

To remove everything: with `defence` on first end the copy of the backups, and then `bash owner.sh defence off` ([the order](../infra/azure/services/defence.md#switching-it-off)), or Azure refuses to delete the vaults, the stores and the environment. Then in the portal open `purser-azure`, and delete each resource in it, the Container App and the jobs first, then the
environment, then the rest. Keep the group itself: the deployment's rights are given on it, and are gone with it. Then:

- the group whose name begins with `ME_` disappears with the environment; look that it did, since it costs money;
- **a deleted vault keeps its name for as long as it can be brought back**, and nobody can shorten that. It costs nothing. `purser-...`, with the server's keys, can be for 30 days. With `vault` on there is a second one,
  `purser-kek-...`, with the key that wraps them, and that one can be for **90 days**. A new first start within that time is refused for the name. Bring back what is still there, **both** when both were made, and leave
  `vault` on or off as it was: `az keyvault list-deleted --query "[].name" -o tsv`, then `az keyvault recover --name <name>` for each;
- the ledgers are gone for good after 14 days, and without the keys they were unreadable from the first day.

What the parts leave outside that group, and nothing above takes away:

| Part | What stays |
|---|---|
| `mail` | The role `Purser mail scanner` of `purser-github` on the whole subscription. [mail.md](../infra/azure/services/mail.md#switching-it-on) has the two commands that take it away |
| `m365`, `teams` | Each one's registration in Entra, with its secret: delete them there. The Teams app in the Teams admin centre. **The Microsoft 365 licences go on costing 7.00 US dollars a user a month** until they are cancelled at Microsoft |
| `copilot` | The registration in the Teams developer portal, the app in the admin centre, and a Copilot licence, which also goes on costing |
| `shield`, `translate` | The name of its account, for the same 48 hours |
| `defence` | What `bash owner.sh defence` made on the subscription and `defence off` leaves, all of it free: the export of the activity log (Monitor, Activity log, Export), five definitions under Policy, and the role `Purser reads findings`. Inside the group the vault `purser-outside` stays until 14 days after its copies were deleted, and costs 12.19 a month until they are ([defence.md](../infra/azure/services/defence.md#switching-it-off)) |
| `fraudlab` | Nothing outside the group. Inside it, Azure may refuse to delete the storage account while a night's record is kept: [fraudLab.md](../infra/azure/services/fraudLab.md#switching-it-off) says how |
| `backup` | Nothing outside the group. Inside it, Azure may refuse to delete the storage account while a backup or a drill's record is kept, 14 days, but **do not count on it: that rule is not locked, and then Microsoft promises no protection against deleting the account**: [backup.md](../infra/azure/services/backup.md#switching-it-off) says how |
| `readers` | The names of its two accounts, for [48 hours](https://learn.microsoft.com/azure/ai-services/recover-purge-resources): a new `readers` within that time is refused. Wait, or purge them in the portal |
| `ask`, `speech` | The names of their accounts, for the same 48 hours. `ask` has none of its own while `readers` is on |
| `auditCopy` | The role `Purser audit copy`, which nobody has any more: `az role definition delete --name "Purser audit copy"`. Inside the group, Azure may refuse to delete the storage account while the files are there: [auditCopy.md](../infra/azure/services/auditCopy.md#switching-it-off) says how. With the files or the database the copy is gone; made anew, it begins with the ledgers as they are then |
| `evidence` | Nothing. **With the ledger every proof in it is gone for good**: take the companies' files out first. When an owner set the lock against deleting, that one goes first |
| `sentinel` | Nothing, once the workspace is gone. Until then it counts what comes in: [sentinel.md](../infra/azure/services/sentinel.md#switching-it-off) |
| `load` | Nothing |
| `monitor`, `events`, `vault`, `about`, `live`, `openCompany` | Nothing but what is said above of the second vault |

## Not proven until it has run

**Seen since, on 30 December 2026:** Container Apps fills in the keys from a vault that only its own subnet may reach, for the server and for the job that looks at the settings first. A version can be stopped while it has all the traffic, and its container is
gone within some 75 seconds; the new one was healthy about 100 seconds later ([run 10](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52833055486), [run 12](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52838275336): so the server was away for at most three minutes each time). GitHub's identity may give the roles that the server and these three parts need, and may make the environment and what `mail.bicep` made then.

Not seen yet:

- That Azure's management gives the list of what lies in a vault, by name, and an empty one for a new vault. The first start on real Azure (30 December 2026) showed that a vault's fence stops the management too unless it is let in, against what Microsoft's page says; since then it is. The first start and every new version look there for the keys, and for the parts' secrets.
  Microsoft [describes the list](https://github.com/Azure/azure-rest-api-specs/blob/main/specification/keyvault/resource-manager/Microsoft.KeyVault/KeyVault/stable/2024-11-01/secrets.json) and says that it is meant for deployments; what it answers about one secret that is not there it does not say, so that is not asked. If it is
  otherwise, the first start stops before the keys are made ("about the list of secrets in the vault"), and starting again does not help: the script has to be changed. Until then what was made costs about 33 euro a month.
- That the share passes its check. The first one, on 30 December 2026, did not: Container Apps had mounted it `soft`, so a write that is not
  answered in time is given up. The templates ask for `hard` since ([`mountOptions`](https://learn.microsoft.com/en-us/azure/templates/microsoft.app/containerapps#volume)); Azure does it: the second check, the same day, found it mounted `hard` and passed the
  kills, the frozen writers, the lock and the lease. It then read the ledger of a payment that stood at the bank, over the system's call that copies
  a folder, and found it damaged. Whether the share or that call was the cause is not known yet: since then the check reads the ledger as SQLite does, tries
  the call beside it, and says how long each was.
- That going back to an older version by hand works.
- From which addresses Container Apps' proxy calls the server. Microsoft documents the ranges it keeps for itself, and that the last address in
  `x-forwarded-for` is its own word; [a user's report](https://github.com/microsoft/azure-container-apps/issues/1666) shows `100.100.0.153`. If it is another range, everybody counts as one visitor for the rate
  limits: look at the address of your own first sign-in in the security log.
- What it really costs. The budget alert on the subscription is the check on that.
- **All of the parts.** Each page ends with what is not proven of it. The ones to look at first: that Defender's results arrive, and with them a mail; that Microsoft 365 takes the rights `m365.md` asks for; what Exchange Online writes about a sender; that the alarms ring and stop as Microsoft's pages say;
  that GitHub's identity may make the ledger of `evidence`, since Microsoft's pages say only an owner of the subscription can; and what that one costs in euro.
- That the job `purser-audit-copy` can take its image minutes after it was given the right, and then sees within eleven minutes that the files of `auditCopy` are as they should be ([what only Azure can show](../infra/azure/services/auditCopy.md#what-only-azure-itself-can-show)). If not, the run stops there with the old server still running: start it again.
- That a run which makes a database for `auditCopy` for the first time ends within the hour that its sign-in lasts. If not, it is red, the old server runs, and the next run finds the database there.
- That Azure is content with the values the parts that are off are given in `parts.bicep`. Whether it looks at them at all when the condition is false, its pages do not say; so they are ones each template would take.
- That the files can be copied from the share as fast as here, so that the server stands still no longer than [backup.md](../infra/azure/services/backup.md#what-it-holds-up) says; and that Azure takes the rule against changes, and the one that ends old backups, on an account that keeps versions.
- That a part's right is gone from the server at once: Azure says that taking a role away can take some minutes to work.
- That a what-if can look into the parts' templates before they were made once. If it cannot, it says less than it shows here.
