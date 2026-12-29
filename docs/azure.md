# The Azure sandbox: a second Purser Cloud, apart from the live one

**A sandbox with test money.** Made-up companies and invoices, only the simulated bank, no customer. It shares nothing with Purser Cloud
on Cloudflare: other keys, another address, another database, and passkeys made at one do not work at the other. The program is the
[Node host](node-host.md). The templates are in `infra/azure/`, and one workflow, `.github/workflows/azure-deploy.yml`, applies them by hand.

**State on 29 December 2026: written and tested here, never run on Azure.** The templates compile and pass Bicep's linter; the deployment's
steps, the lease and the check of the share ran against stand-ins and on a local disk. What only a real run can show is
[at the end](#not-proven-until-it-has-run).

## What runs where

Everything is in one resource group, `purser-azure`, in Sweden Central.

| Piece | What it is | Who reaches it |
|---|---|---|
| Container App `purser` | The server: one container, 1 vCPU and 2 GiB, never two | The internet over https, or only the ranges in `AZURE_ALLOWED_RANGES` |
| Three jobs | The keys, the check of the share, the first start. They do nothing until the workflow starts them | Nobody |
| File share `ledgers` | NFS 4.1 on SSD, 32 GiB: the ledgers, the cloud's database, the documents | One subnet |
| Blob containers `lease`, `backups` | The lease that says which server may write; a place for backups, which nothing writes yet | One subnet, with the server's identity |
| Key Vault | The six keys, each at a fixed version, and the hashes of the admin's keys | One subnet, with the server's identity |
| Container Registry | The images, used by digest | The internet, with a sign-in of Azure's; there is no anonymous pull |
| Log Analytics | What the server says, and who read which key; 30 days | Who has a role on it |
| Network `purser-network` | One subnet for the containers; room for more | |
| Two identities | The server's reads keys and holds the lease. The setup's makes keys, and only one job has it | |

Azure keeps the public addresses and the load balancer of the environment in a resource group of its own, whose name begins with `ME_`.

Later services each get a file of their own that uses these: PostgreSQL and private endpoints a subnet, the models and Service Bus a role
for the server's identity, Defender and alerts the workspace.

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

1. **The kinds of service it uses are switched on** (Subscriptions, the subscription, Resource providers, Register). Needed: `Microsoft.App`,
   `Microsoft.ContainerRegistry`, `Microsoft.ContainerService`, `Microsoft.Insights`, `Microsoft.KeyVault`, `Microsoft.ManagedIdentity`,
   `Microsoft.Network`, `Microsoft.OperationalInsights`, `Microsoft.Storage`. The portal's list shows which are.
   `Microsoft.ContainerService` is easily missed: no template names it, but Microsoft's own steps for an environment in a network of one's own
   [register it](https://learn.microsoft.com/azure/container-apps/vnet-custom). It costs nothing.
2. **The app `purser-github` has two roles on `purser-azure`**: Contributor, to build, and Role Based Access Control Administrator, to give the
   two identities theirs. Without the second the first start stops at the foundation.

Then in GitHub (Settings, Environments, `azure`):

1. `AZURE_CLIENT_ID`, `AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` are there already (`azure-check` uses them).
2. Run `npm run cloud:admin-key` on your own machine. Keep the key it shows. Put the *entry* it prints, with `serial:1` in front, in the
   environment secret `AZURE_ADMIN_KEYS`. It holds hashes; an admin's key itself is refused. Without it nobody can make a company.
3. If only you should reach it: your address range, as `203.0.113.7/32`, in the environment secret `AZURE_ALLOWED_RANGES`.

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

If the first start breaks off, start it again: what was made is kept, and a data folder that is there is left as it is. If Azure refused the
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

If anything fails, it says at what, and the share gets no folder for the server. **Then the answer is a small virtual machine with a managed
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
- **Who may deploy can read the keys.** The role Contributor on the group can list a container app's secrets, and can start a program that prints
  them. GitHub's identity has that role: the approval in the environment `azure` is what stands in front of it, and so is your own account.
- **The registry is on the internet.** A firewall for it needs the Premium registry, about 46 euro a month. It takes only a sign-in of Azure's.
- **No backups yet.** The container is there and nothing writes in it. Deleted shares can be brought back for 14 days; a file that was damaged
  or deleted inside the share cannot.
- **One data centre, one container.** No copy elsewhere, no standby. Azure moves the container when it likes; payments wait meanwhile.
- **No flood protection** and no second door in front of the admin's pages: [what the Node host does not guarantee](node-host.md#what-it-does-not-guarantee) holds here too.
- **Nobody is called when it is down.** There are no alerts yet. Above 0.16 GB of logs a day the rest of that day is not kept.
- **GitHub's public log.** It has the names of the steps, codes of errors and the images' digests. The addresses of the sandbox are masked, and
  Harden-Runner, which would show publicly which hosts a job reached, is told to report nothing for the jobs that sign in.
- **What it may call.** The container can reach the whole internet; the program itself refuses private addresses.
- **The container's own file system can be written to.** Container Apps has no switch for a read-only one. The program belongs to root, and the
  server does not run as root.

## To stop, and to remove everything

`stop the server` in the workflow stops the container's costs; the share, the addresses, the balancer and the registry go on, about 33 euro a month.

To remove everything: in the portal open `purser-azure`, and delete each resource in it, the Container App and the jobs first, then the
environment, then the rest. Keep the group itself: the deployment's rights are given on it, and are gone with it. Then:

- the group whose name begins with `ME_` disappears with the environment; look that it did, since it costs money;
- the vault stays "deleted, can be brought back" for 30 days and costs nothing. A new first start within that time is refused for its name:
  bring it back first (`az keyvault recover`);
- the ledgers are gone for good after 14 days, and without the keys they were unreadable from the first day.

## Not proven until it has run

- That Container Apps fills in a key from a vault that only its own subnet may reach. Microsoft's pages say the call leaves through that subnet;
  people have [reported](https://learn.microsoft.com/en-us/answers/questions/5509977/) it failing with a vault that is closed altogether. If it fails, the deployment
  says so before any payment exists.
- That the share passes its check, and how it is mounted.
- That going back to an older version by hand works.
- That a version can be stopped while it has all the traffic, and how soon its container is gone.
- From which addresses Container Apps' proxy calls the server. Microsoft documents the ranges it keeps for itself, and that the last address in
  `x-forwarded-for` is its own word; [a user's report](https://github.com/microsoft/azure-container-apps/issues/1666) shows `100.100.0.153`. If it is another range, everybody counts as one visitor for the rate
  limits: look at the address of your own first sign-in in the security log.
- That GitHub's identity may give the roles the templates give, and may make an environment that needs a resource group of its own.
- What it really costs. The budget alert on the subscription is the check on that.
