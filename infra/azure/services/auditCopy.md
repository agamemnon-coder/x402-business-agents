# The second copy of each company's audit log

The [Node host](../../../docs/node-host.md) keeps each company's ledger in a file, and what it compares a restored ledger with (payments sent, stops,
revoked keys) in another file on the same disk. Put that disk back to an earlier day and both agree: a payment made since is made again. The test
`test/node-host-azure-audit-copy-money.test.ts` shows exactly that. This part keeps a copy that does not go back with the disk, in a place where rows
are only added. **A ledger that is older than its copy plans and pays nothing.**

**State on 30 December 2026: written, and never run on Azure.** The files were tested on a stand-in that follows Microsoft's pages, the database on a stand-in and on a real PostgreSQL 16 on our own machine. Test money only.

## Files or a database

The copy is kept in one of two places. What it does for a customer, and when it refuses, is the same in both; the same tests run on both.

| `store` | What it is | Euro a month |
|---|---|---|
| `file`, and when nothing is said | Files that only grow, in the storage account that is there already | No fixed sum; below 1 for ten thousand payments |
| `database` | A small PostgreSQL server of its own | 17.66, used or not |

**Why files are the usual one.** On 30 December 2026 our own run asked for the database in Sweden Central, and Azure had none of the smallest kind left in any zone (`RegionalAllocationFailed`); others [report the same](https://learn.microsoft.com/answers/questions/6111989/postgresql-flexible-server-burstable-b1ms-and-b2s). A
list of what is offered does not show that. And a few hashes do not need a server. The files also add no new thing that can fail by itself: the lease lies in the same account, and without its lease the server pays nothing anyway.

To have the database, say so in `AZURE_PARTS_VALUES`: `"auditCopy": { "store": "database" }`.

## What it does for a customer

- **An old backup cannot pay a bill twice unnoticed.** Before each payment is planned, begins, and is sent to the bank, the newest row of the copy must be in
  the ledger with the same hash, and every newer row of the ledger must have reached the copy.
- **A log that was rewritten is found from outside.** Whoever changes a copied row and hashes the rest anew has another hash than the copy.
- **It holds no invoice, name, account or amount.** Per row: the company's id, the position, the row's hash and the hash before it; in the database also when it was copied.

| What it finds | What happens |
|---|---|
| The copy has a row the ledger lacks | No payment: these records were put back from an earlier moment |
| Another hash at the same position | No payment: these are other records, or changed ones |
| The ledger's new rows do not verify | No payment, and they are not copied |
| The server itself could change the copy, or what keeps it from being changed (the rule on the files, the tables' own refusals) is off | No payment: such a copy proves nothing |
| The end of a file is torn, or is not the row it must be | No payment: that is no answer |
| The copy does not answer, or not clearly, when a payment is planned or begins | No payment until it does. One that was approved stays approved, and a person tries again. All else goes on |
| It answered when the payment began, and falls silent before the bank is asked | It is asked up to three times, within 20 seconds in all. Its turn behind other companies that are about to pay counts in those 20 seconds, so many at once can mean fewer tries. Still nothing: nothing is sent, and **that payment is over**. It needs a new request and a new signature. A restart of a database server at that moment does this, and so does a storage account that is busy for as long. One that may already be at the bank stays under way, and is looked up there again |
| The copy is behind, or empty | It is filled up, and payments go on |

**Why no answer stops payments.** A payment made without the copy is one no copy knows of. An older ledger put back after that would look like the
newest one, and pay it again. So the copy's hours are the payments' hours: those of one storage account in one data centre, or of one small database server without a standby.

**The copy is asked first, the last checks come after it.** Its answer can take seconds, so nothing waits for it between a last check and the bank.
Before each payment, conversion, batch and resend the order is: the copy; then whether the company still pays, the platform freeze and Airwallex's
switches (which count within five seconds); then what Purser always checks last, in the order it always had: the payee's account as Airwallex has it now, the
signed terms and their window, the holds, the limits, the sanctions list, and the stop. The floor of the balance is judged after the wait too, on what the
bank says then. So what changed during the wait is seen: an account changed at Airwallex, a window that ended, money that left, a stop by a person. A batch asks twice: before its lines are added, and before Airwallex's draft is read back and submitted. One
that is refused there has its draft deleted at Airwallex, and its bills are free for a new request. If Airwallex is switched off or frozen by then, it cannot
be asked for that either: nothing is sent, the bills stay under way, and the hourly look at Airwallex deletes the draft and frees them once it may be used again.

A payment that a crash or a lost answer left under way is looked up at the bank first. What the bank has is taken over without asking the copy, since nothing is sent.
Only if it has nothing is the copy asked, and then the checks. **A payment for which the copy was not asked is refused** by the same code that hands
it to the bank, so a way to pay that is added later cannot leave it out. A file for the company's own bank is not made while the copy says no, and not handed out.

**If the server stops during the wait,** nothing was sent, and the ledger shows that: a payout's row is written after the wait and before the payout is sent, and
the step of a conversion says until then that none was sent. The next start judges the payment anew, its floor above all. It pays once, or it closes the payment: the
money it held is free, and the bill can be paid with a new signature. That also happens when what refuses it at that start is only passing, such as a pause. A batch's
draft at Airwallex is then deleted. Only what the bank may have stays under way, and is looked up there.

One thing is not seen after the wait: **what waits for its turn.** A company's engine does one action at a time. "Stop all payments" by a signed-in person does not wait for that. The CFO's emergency
stop, the pause an alarm sets, and a hold or a freeze by Sentinel Guard do: asked for during the wait, they begin after that payment, so they do not stop it,
only the next. That is at most those 20 seconds, and what the bank itself takes.

Each refusal is a line in the server's log: `audit_copy_refused`, `audit_copy_not_kept` or `audit_copy_no_answer`. With `monitor` on the first two are an e-mail (`ledger-refused`); no answer is not, and is heard of when a payment is refused. What was held back before the bank is in the
company's own log too, with the reason (`transfer.held_before_create`, for a conversion by itself `fx.held_before_create`, for a batch `awx_batch.refused_and_deleted`).

## The pieces

| | |
|---|---|
| `auditCopy.bicep` | Which of the two places |
| `auditCopy-files.bicep` | Two containers, their rule, and who may do what |
| `auditCopy-database.bicep`, `auditCopy-owner.bicep` | The database server, its own subnet, who reaches it, and who administers it |
| `auditCopy-job.bicep` | The job that looks at the files or makes the tables with each new version, and lets a company go on after a restore |
| `cloud/node-host/azure/auditCopy.ts`, `auditCopyStore.ts` | The settings, the comparison and the copying, and the three things it asks of a place |
| `cloud/node-host/azure/auditCopyBlobs.ts` | The files |
| `cloud/node-host/azure/auditCopyDatabase.ts`, `auditCopyPg.ts`, `auditCopySql.ts` | The database: a small client of PostgreSQL's protocol, and every statement there is |
| `cloud/node-host/azure/auditCopySetup.ts` | The job's program |
| `cloud/src/engine/auditCopied.ts` | The place in the engine. Without a copy it does nothing |
| `src/executors/beforeCreate.ts`, `src/airwallex/routedRail.ts` | Where each payment asks it, and where one that did not is refused |

| Setting | |
|---|---|
| `AZURE_AUDIT_COPY_BLOBS` | `https://<account>.blob.core.windows.net/audit-copy`, for files |
| `AZURE_AUDIT_COPY_HOST` | `<name>.postgres.database.azure.com`, for a database |
| `AZURE_AUDIT_COPY_IDENTITY` | The client id of the server's managed identity, for both |

None set: there is no copy. A place without the identity or the identity without a place, both places, or a name that starts the same and is none of these: the server does not start (exit 2). All right, in a
container without a managed identity: it does not start either (exit 1). Its log says at each start whether there is one (`node_host_ready`, `audit_copy`).
`test/node-host-azure-audit-copy-server.test.ts` starts the built server with each of these.

## How the files are kept

- **One file a company, named by its first row**: `audit-copy/<company>/<restart>/<first row>`. A line for each row: position, hash before it, hash. A file takes [50,000 additions](https://learn.microsoft.com/rest/api/storageservices/append-block#remarks); then the next begins. So
  nothing has to be listed or remembered: the length of a file says which row its last line must be, and what the next file is called.
- **An addition says at which length it goes** (`x-ms-blob-condition-appendpos`). Of two servers that write at once only one does. After an answer that was lost the server looks first; whichever of two equal additions comes second is refused.
- **A rule on both containers** ([time-based retention](https://learn.microsoft.com/azure/storage/blobs/immutable-container-level-worm-policies#allow-protected-append-blobs-writes) with `allowProtectedAppendWrites`): a file can be made and added to; what is in it can be changed or deleted by nobody, until seven years after its last addition.
- **What a person accepted after a restore is in a second container**, `audit-copy-accepted`. The server only reads it.
- **The server's identity has a role that reads and adds, and nothing else.** Microsoft's [table of rights](https://learn.microsoft.com/rest/api/storageservices/authorize-with-azure-active-directory#permissions-for-blob-service-operations) has `blobs/add/action` for "Put Blob: to create new blob" and for "Append Block"; a change needs `blobs/write`, a deletion
  `blobs/delete`. No built-in role has the one without the others, so the subscription's owner makes one, `Purser audit copy`, with `bash owner.sh ready`: the deployment may give roles and [not make one](https://learn.microsoft.com/azure/role-based-access-control/custom-roles#who-can-create-delete-update-or-view-a-custom-role).
- **The server proves to itself that it can change nothing**, when it begins, after a quiet minute and at least every five minutes. It asks for what it must not be able to do (change, delete, manage a container, add to what was accepted), each time about a file that is not there or a lease nobody has, and under a
  condition nothing meets. With a wrong right the answer is "not there" or "condition not met", without it "no right"; nothing is changed either way. And it reads that the rule is there. Any other answer, such as that of a closed network, proves nothing, and nothing is paid.

## How the database is kept

**Why a client of our own.** The database [speaks PostgreSQL's protocol only](https://learn.microsoft.com/azure/postgresql/security/security-tls). What
Microsoft offers over HTTP, [Data API builder](https://learn.microsoft.com/azure/data-api-builder/overview), is one more container to run, which holds that same
connection. This repository has no PostgreSQL package, so the three statements the server needs go over some 300 lines of its own: TLS 1.3 with a verified
certificate and name, Entra's token as the password, values beside the statement and never in it, and any answer but the expected one ends the connection.

**Who may do what.** No password exists. The server's role may read, and add a row; the tables take a row only as the next one of its company, linked to
the one before. They refuse a change, a deletion and an emptying themselves, to their owner too. That owner is an identity only the job has.

## Switching it on

1. Give `bash owner.sh ready` in the Cloud Shell once, also if you did before 31 December 2026: it makes the role for the files. The run looks for it first, and stops with that command when it is not there. A database needs none.
2. Add `auditCopy` to `AZURE_PARTS` and run **azure-deploy**, `new version` ([azure.md](../../../docs/azure.md#the-parts)). It has one value, `store`, which may be left out. A database takes some minutes to make.
3. The run then starts the job `purser-audit-copy` while the server that runs still does. With files it sees that both containers have their rule, that its own identity can change nothing in them, and that a file under the rule can be made and added to (one line in a file of its own, `set-up`, which stays); it waits up to
   eleven minutes for rights that were just given. With a database it makes the tables. **A server that asks a copy which is not set up pays nothing**, so when the job does not succeed the run
   is red and the old server goes on; start it again. Each later version starts the job once more, and nothing that is kept changes.
4. The server's own rights are as new as the job's. Where they work a few minutes later, nothing is paid for those minutes, and then it goes on by itself.
5. The next payment of each company, or its next action, copies its log from the first row. A ledger that was already old on that day is taken as it is.

## After a restore

1. The log says `audit_copy_refused` with the company, `copy_row`, `ledger_row` and `ledger_hash`. The rows between the two are what was lost.
2. **A person compares that company with the bank**, payment by payment, from the time of the ledger's last row. Better than going on: find the newer disk.
3. Only then, let this very ledger go on. The portal cannot start a job with other words, so in Azure's command line:

   ```sh
   az containerapp job show -n purser-audit-copy -g purser-azure --query properties.template -o yaml > job.yaml
   # in job.yaml, args: [audit-copy.mjs, accept, <company>, <ledger_row>, <ledger_hash>]
   az containerapp job start -n purser-audit-copy -g purser-azure --yaml job.yaml
   ```

   `look` with a company alone says what the copy has. The rows from before stay. The first ledger that goes on from the accepted row is the company's
   from then on; one with another row there stays refused. Purser does not know what was lost: a bill that was paid after the restored moment can be
   planned again, and only step 2 finds it. The same `accept` given twice changes nothing. Only when these records are put back to that very row a second time, and were compared with the bank a
   second time, `again` goes behind the hash.

## Moving it

From a database to files, or back: change `store` and run `new version`. The what-if says that the copy moves. **It begins there with nothing**, and is filled from each ledger as that is then: one that is an older one at that moment is taken for the newest. So look first that the log has no `audit_copy_refused`.
What was accepted after a restore is not needed any more. The old place stays, and the server keeps its right to add there until the part is switched off or the old place is deleted.

**What a run that failed left behind.** When Azure had no database left, the pieces around it were made all the same: the rules `purser-copy`, the subnet `copy`, the private zone with its link, and perhaps the identity `purser-copy-owner`. None hinders the files, and the identity is used again: leave that one. The zone costs 0.46 euro a month. To take them away, in this order, once
there is no server `purser-copy-…` in the group:

```sh
az postgres flexible-server list -g purser-azure --query "[].name" -o tsv    # must say nothing
az network private-dns link vnet delete -g purser-azure -z purser-audit.private.postgres.database.azure.com -n purser-network --yes
az network private-dns zone delete -g purser-azure -n purser-audit.private.postgres.database.azure.com --yes
az network vnet subnet delete -g purser-azure --vnet-name purser-network -n copy
az network nsg delete -g purser-azure -n purser-copy
```

## What it does not protect

- **The last moment.** What was written after the last answer from the copy (at most one action, or what was done while the copy was away) is not in it.
  A disk put back to within that moment looks like the newest. That a payment had begun is always in it before the bank is asked. What the last checks note after the copy's answer (a batch's draft read back, an
  account at Airwallex that can be read again) goes there with the next rows.
- **Both changed, by whoever manages the resource group.** That is you, and GitHub's identity that deploys. **With files:** the rule is not locked. [Microsoft says](https://learn.microsoft.com/azure/storage/blobs/immutable-container-level-worm-policies#scenarios) that such a rule does not keep the storage account from being
  deleted, and whoever manages the account can shorten the rule or take it away, and then delete the containers. Nobody can change a single line and leave the rest looking whole while the rule is there. **With a database:** its owner is the job's identity, and could take the tables' refusals away; it can also be put back to an
  earlier moment as a whole, which files cannot. In both, [whoever may start the job](https://learn.microsoft.com/azure/container-apps/jobs#permissions) can let a company go on, and whoever may give roles can give the server more than it should have: the server sees that within minutes, and pays nothing. Microsoft's own operators are above all of it.
- **The rule is not locked, on purpose.** A locked one can never be shortened or removed, so the storage account with the lease and the backups could not be deleted for seven years. It would probably also stop the next deployment, which writes the rule anew. Who wants that keeps such files in an account of their own.
- **After seven years** without an addition a file can be deleted by whoever has that right; the server never has. It can still not be changed.
- **What was deleted by such a hand** can be [brought back for 14 days](https://learn.microsoft.com/azure/storage/blobs/soft-delete-container-overview), as long as the storage account itself is there. That is a help, and no protection.
- **A copy that is lost.** It is filled from the ledger as that is then. A ledger that is older at that same moment is taken for the newest.
- **A stolen server.** Whoever runs code in the server can add rows, which stops payments, and can pay without asking. It cannot take a row back. In the files it can also add lines that do not follow, or make files under names of its own; the database refuses those itself. In both cases what comes of it is that nothing is paid.
- **What a row says.** Only that it is the same one. The records themselves need their own backup.
- **Erasure.** A hash of a row that holds personal data can still count as personal data. Erasing in Purser keeps the log's rows and their hashes as they
  are, so nothing changes here. When a whole company is deleted, its rows stay in this copy, under its random id, until the database is deleted or the rule on the files is taken away and they are.
- **Two data centres.** One storage account in one data centre, three copies there; or one database server with backups in the same one.

## What it costs

List prices for Sweden Central before VAT, from Microsoft's [retail price list](https://prices.azure.com/api/retail/prices). There is no fixed sum for the files.

| Files (read on 30 December 2026; Blob Storage, Hot, LRS) | For ten thousand actions or payments |
|---|---|
| One addition each, 0.0456 euro for 10,000 | 0.05 euro |
| Four looks for each question (what was accepted, the file, its end, and once more where a file is full), 0.0036 euro for 10,000 | 0.01 euro |
| The questions whether it could be changed: nine each time, and only after a quiet minute or after five busy ones. Were each action the first after a quiet minute, and Azure to count all nine as writes | 0.41 euro |
| Keeping 146 bytes a row, 0.0168 euro a GB a month: a million rows | below 0.01 euro a month |

A payment asks three times, and adds only what is new. Counted at its worst, that is 0.60 euro for ten thousand payments a month, and nothing when nothing happens.

| The database (read on 29 December 2026) | A month of 730 hours |
|---|---|
| Server B1ms (1 core, 2 GB), 0.0181 euro an hour | 13.21 euro |
| 32 GB storage, the smallest, 0.1248 euro a GB | 3.99 euro |
| Private DNS zone | 0.46 euro |
| Backups of seven days, [up to 32 GB](https://learn.microsoft.com/azure/postgresql/backup-restore/concepts-backup-restore#backup-storage-cost); beyond that 0.0939 euro a GB. How much an idle server makes was not measured | 0 |
| The subnet, its rules, the identity | 0 |
| **Together** | **17.66 euro** (19.41 dollars) |

In the database a row takes about 260 bytes with its index (measured on PostgreSQL 16), so 32 GB is some hundred million rows. The server [starts again by itself seven
days](https://learn.microsoft.com/azure/postgresql/configure-maintain/concepts-limits) after it was stopped; while it is stopped, nobody can pay.

## Switching it off

Take `auditCopy` out of `AZURE_PARTS` and run `new version`: the server is not given the two settings, and payments go on without the comparison, as before.

**Files.** The run takes the server's rights on both containers away. The files stay. They cost next to nothing; but while they are there, Azure may refuse to delete the storage account (Microsoft's page says both). To delete them, in the Cloud Shell, with the storage account's name (`purserblobs…`) in `ACCOUNT`:

```sh
for c in audit-copy audit-copy-accepted; do
  tag=$(az storage container immutability-policy show -g purser-azure --account-name "$ACCOUNT" -c "$c" --query etag -o tsv)
  az storage container immutability-policy delete -g purser-azure --account-name "$ACCOUNT" -c "$c" --if-match "$tag"
  az storage container-rm delete -g purser-azure --storage-account "$ACCOUNT" -n "$c" --yes
done
```

Then delete the job `purser-audit-copy` and the identity `purser-copy-owner`, and last the role: `az role definition delete --name "Purser audit copy"`. Deleting the files deletes the copy, after 14 days for good. Switched on again later, it begins anew.

**A database.** It is still there and paid for, and in it the
server's role, which nobody uses. Delete the server `purser-copy-…`, and after it the subnet `copy`, its rules `purser-copy`, the zone, the job and the identity `purser-copy-owner`, which may take images from the registry until then. Deleting the server deletes the copy. Switched on again later, it begins anew.

## What only Azure itself can show

The stand-in answers as Microsoft's pages say. What they do not say, or not clearly:

- That a role with `blobs/add/action` and without `blobs/write` makes a new append blob. The [table](https://learn.microsoft.com/rest/api/storageservices/authorize-with-azure-active-directory#permissions-for-blob-service-operations) says "new blob", the page of [Put Blob](https://learn.microsoft.com/rest/api/storageservices/put-blob#permissions) "new block blob". The job tries exactly this before
  the new server is started.
- That "no right" (`AuthorizationPermissionMismatch`) comes before "not there" and before "condition not met". If it came after, the server would think it could change the copy, and pay nothing. The job asks the same questions first.
- That a rule on a container works in an account that keeps versions, and that Azure takes it a second time with the next deployment. The part `backup` relies on the same.
- That Azure makes the containers and rules while the parts beside it change the same storage account in the same run. If it stops there, the server that runs was not touched, and starting it again helps.
- How soon a new role works. Microsoft says up to ten minutes.
- How long an answer takes. Each question has five seconds, and a payment twenty in all.
- That the commands above for taking things away do it. They are from Microsoft's reference, and were not tried.
