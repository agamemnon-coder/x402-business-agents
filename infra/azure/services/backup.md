# The nightly backup, and the drill that tries it out

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** Built and tested on stand-ins for Azure,
with the real engine on a local disk; it has not been deployed, and no real Azure service has answered it yet.

Every night at 02:37 UTC the server copies its ledgers and documents to a container where the server cannot change them for 14 days. Every Sunday at 04:07 UTC
a job fetches the newest copy, checks all of it, and writes down whether it is good and how long that took.

```text
the server, by its own clock ──► container "backups": <set>/ledgers/…  <set>/files/objects/…  and last <set>/manifest.json
                                       │  reads
                                       ▼
Azure's clock ──► the drill, an identity of its own ──► container "backup-drills": <time>.json ──► the server's log, once an hour
```

## What it does for a customer

- A ledger that was damaged or deleted can be had again as it was that night, with every payment as it stood, also one that was at the bank without an answer.
- That the copy can be used is not assumed. Each week it is fetched and read through, and the record says so, or says what is wrong with it.
- Whoever runs the sandbox sees in one line when the last backup and the last drill were, and in how many seconds.

## What is in it

One **set** is the data folder of one moment: the host's own list, the cloud's database and each company's ledger, then each document. The databases are handed over by SQLite itself
(`serialize`), all in one turn of the server, so none is of a later moment than another. What is written afterwards is not in it, also while the files are still going out.
The manifest comes last. It has the size and the SHA-256 of every file, and of every audit log its last row and that row's hash. **A set without its manifest is no backup.**

The moment can lie in the middle of a request that writes in two files. That is what a server that was killed then would leave as well, and the next start deals with it as with that.
A document that a company deleted between that moment and its turn is not in the set; the manifest counts those.

**No key is in it.** The documents and the sealed texts are encrypted in the backup as they are on the disk. Without the six keys in the vault nobody reads them. The rest of a ledger, such as names
and amounts, is not encrypted by Purser, only by Azure on its disks.

## When there is none

| What happens | What it does |
|---|---|
| The server lost its lease before the upload, or before the manifest | Nothing goes out, or the set has no manifest: another server may be writing by then |
| One ledger is not open, fails, or is in a transaction | No set at all: one without a company would look whole |
| The databases are over 128 MiB together, or the set over 1 GiB or 5,000 files | No set, and no other try that night |
| Something stands under a name already | It is not written over |
| A company's engine is at work each time it looks, once a second for ten minutes | No set |
| The store does not answer | Three times for a file, then no set |

The stop for the whole platform does not stop the backup: it moves no money and changes no company's data, and in an emergency a fresh copy is what one wants.

After any of these but the size it tries again an hour later, three times a night. A server that was down at 02:37 makes the backup when it is back. The very first is made as soon as the part is on.

## What it holds up

The copy of the databases stops everything else in the server for as long as it takes: 82 milliseconds for 120 MiB on the machine it was built on. So it is taken only while no company's engine is at work, and no payment that is
under way waits for it. A request that comes in just then waits those milliseconds. On Azure's share it was not measured; at the 100 MiB a second that is paid for, the most that is allowed would take 1.3 seconds, a small part of the lease.
Everything after that goes on beside the server's work, and a stop breaks it off at once.

## The drill

It goes through the newest set that has a manifest, in an empty folder of its own container that is gone afterwards. It may read the backups and write its own records. It has no share, no key of the vault and no bank, and it starts no server.

| `why` | What it means |
|---|---|
| `no_set` | There is no set with a manifest |
| `manifest_unreadable` | The newest manifest is cut, or is not what the server writes. An older set is not taken in its place |
| `file_missing`, `file_changed` | A file is not there, or is not of the size and the SHA-256 in the manifest |
| `file_not_named` | The host's list has a company for which there is no ledger in the manifest |
| `database_damaged` | SQLite's integrity check found something, or the file was not made by this server |
| `log_broken` | A row of an audit log does not follow from the one before it |
| `log_end_differs` | The log holds together, and does not end where the manifest says |
| `too_large` | It is larger than the job has room for |
| `too_old` | All of it is good, and it is more than three days old |
| `not_finished` | The drill broke off, for example because the store did not answer. It says nothing about the backup |

`unfinished` counts newer sets that have no manifest. `file` is the file it is about, `seconds` the time from the first question to the last check. A drill that did not pass ends its job in red, and is not tried again by itself.

## The line for whoever runs the sandbox

In the server's log, after each try and once an hour. No page and no health check shows it.

| In the log | |
|---|---|
| `backup_state` | The last backup, its set, files, bytes and seconds; the last drill, its seconds, and whether it passed |
| `backup_made`, `backup_not_made` | One night's, with the reason and whether it is tried again |
| `backup_late` | No backup for 28 hours |
| `backup_nearly_full` | The last set was over 70% of the most that one may be, in files, bytes or databases. Past the most there is **no backup at all, of any company**, and one company can fill it alone: it may keep more than a whole set holds. Raise the limits in `cloud/node-host/azure/backupSet.ts`, or see who keeps so much |
| `backup_drill_late`, `backup_drill_failed` | No drill for eight days; or the last one did not pass, with its `why` |
| `backup_drill_unread` | What the drills wrote cannot be read |

```kusto
ContainerAppConsoleLogs | where ContainerAppName == 'purser' and Log contains 'backup_state' | top 1 by TimeGenerated | project Log
```

With `monitor` on, the errors among them are the alarm `needs-a-look`, which stays up for as long as they are so. The job's own line, `backup_drill`, is under `JobName == 'purser-backup-drill'`.

## After a loss

**No command does this, and none is meant to.** A backup that is laid over live data destroys what is left of it. And **an old copy can pay again**: it knows nothing of what was paid after its moment, and a payment that was signed and waiting then is made as soon
as a server starts on it, without anybody signing. So a person does it, in this order.

1. **Stop the server** (`stop the server` in the workflow) and see that no container of it is left. Leave the damaged share as it is: a newer ledger in it may still be whole, and is better than any backup.
2. **Choose the set.** The newest with a manifest that passed its drill, or a newer one that you check in the same way. Its `taken_at` is the moment from which everything is lost. Write that down.
3. **Compare with the bank before any server runs on it.** Ask the bank for every payment since that moment, with some hours before it, and hold each against the ledger of the set, company by company: by the request id, the payee's account and the amount. What the bank has and the
   ledger does not have as paid would be paid once more. With `auditCopy` on, the server itself pays nothing from an older ledger until a person has done this and accepted that ledger ([how](auditCopy.md#after-a-restore)). Without it nothing holds it back, so do not start it.
4. **Lay the set in a new, empty share**, never over the old one. The names in the set are the places in the data folder (`ledgers/…`, `files/objects/…`). A set without documents still needs the empty folder `files/objects`. The files belong to the server's user, 65532. The container answers one subnet only: let your own address in
   for that time, with the role Storage Blob Data Reader, and take both away again.
5. **Start the server of the version in the manifest** (`commit`), or a newer one, with the same six keys. An older one refuses the database, and other keys open nothing.
6. Tell each company the moment its records are of. What it did since then, it does again: approvals, new suppliers, changed limits, and above all stops and people who were taken off. Somebody who lost access after that moment has it again.

In this sandbox the simulated bank is itself in the company's ledger and goes back with it. There is then nobody to compare with, and no money either.

## What it costs

Azure's price list for swedencentral, before tax, read on 30 December 2026 (prices.azure.com/api/retail/prices).

| | A month |
|---|---|
| Keeping the sets, 0.0168 euro a GB. One is there for 35 days and can be brought back for 14 more, so about 50 at a time. Each of 1 GiB, the most: 0.90 | under 0.90 euro |
| Writing them, 0.0456 euro for 10,000 files. 5,000 a night, the most: 0.69 | under 0.69 euro |
| The drill: half a processor (0.000024 US dollar a second for a whole one) and 1 GiB (0.000003 a second). If it hung for its full 30 minutes every week: 0.12 US dollar | under 0.12 US dollar |
| Reading, 0.0036 euro for 10,000 files | under 0.01 euro |

With a few small companies it is some cents.

## What it does not protect

- **What happened since the last night.** Up to a day is lost, and more when nights failed.
- **The data centre.** The backups are three copies in the same one as the share, and in the same resource group. When it burns down, or the group is deleted, both are gone.
- **The rule can be taken away.** It is not locked. Whoever manages the resource group can shorten it, remove it, or delete the whole storage account with every set in it. The server and the drill cannot. With [`defence`](defence.md) on, nobody deletes that account while its rules stand, and there is [a copy out of reach](defence.md#the-copy-out-of-reach).
- **A stolen server.** It cannot change or delete a set for 14 days; from then until Azure deletes it, after 35, it can. It can write sets that are not true, and the drill finds them good when they agree with themselves. The head of an audit log can be compared with `auditCopy`, where that is on.
- **A mistake that goes unseen for more than 35 days** is in every set by then.
- **The keys.** They have a protection of their own: 30 days in which a deleted one can be brought back. A lost key makes the documents of every backup unreadable.
- **Erasure.** A company or a person that is erased in Purser stays in the sets that are there, for at most about 50 days; with [`defence`](defence.md#the-copy-out-of-reach) on, 65.
- **The drill opens nothing that is encrypted**, so it finds a document that is there and whole, not one that no key opens.

## Switching it on

Add `backup` to `AZURE_PARTS` and run **azure-deploy**, `new version` ([azure.md](../../../docs/azure.md#the-parts)). It has no value to be told. Within some minutes the log has `backup_made`. A new role can take some minutes to work: then the first try fails
with 403, and the next is an hour later. The first drill is on the next Sunday; to have one now, start the job `purser-backup-drill` in the portal. It passes over a set that is still going out.

| Setting | |
|---|---|
| `AZURE_BACKUP_SETS` | The container of the backups. The server writes it, the drill reads it |
| `AZURE_BACKUP_DRILLS` | The container of the drills' records. The drill writes it, the server reads it |
| `AZURE_BACKUP_IDENTITY` | The client id of the identity: the server's own, and in the job the drill's |

None of them: the part is off. Some of them, a wrong one, or a name that only begins the same: the server does not start, and says which.

## Switching it off

Take `backup` out of `AZURE_PARTS` and run `new version`. The server makes no more backups, and its rights on both containers are taken away. **The sets still end after 35 days**, by Azure's own rule: take what you want to keep out first, or delete the rule `old-backups`. The job goes on once a week and
says `too_old` soon; delete `purser-backup-drill` in the portal, and the identity of the same name. To delete the sets earlier, delete the rule on the container first. Whoever manages the account can delete all of it, sets and all: the rule is not locked, and "[unlocked policies don't provide delete protection](https://learn.microsoft.com/azure/storage/blobs/immutable-container-level-worm-policies#scenarios)".

## Not tried

- That `serialize` reads the files from the share as fast as from a local disk, and that the share's locks let it.
- That Azure takes the rule against changes on a container whose account keeps versions, and that the rule that ends old sets works on it. If it did not, the sets would stay and cost more each month.
- That the store takes one file of up to 128 MiB in one call within three minutes.
- That Azure makes these rules while the parts beside it, such as `fraudlab`, change the same storage account in the same run. If it stops there, the server that runs was not touched, and starting it again helps.

## Sources

learn.microsoft.com, read on 30 December 2026: immutable storage overview, container-level WORM policies, lifecycle management policies, Container Apps storage mounts (2 GiB of disk with half a processor), Container Apps jobs (schedules are in UTC), Put Blob, Get Blob and List Blobs. sqlite.org: `sqlite3_serialize`.
