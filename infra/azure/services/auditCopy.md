# The second copy of each company's audit log

The [Node host](../../../docs/node-host.md) keeps each company's ledger in a file, and what it compares a restored ledger with (payments sent, stops,
revoked keys) in another file on the same disk. Put that disk back to an earlier day and both agree: a payment made since is made again. The test
`test/node-host-azure-audit-copy-money.test.ts` shows exactly that. This part keeps a copy that does not go back with the disk, in Azure Database for
PostgreSQL, where rows are only added. **A ledger that is older than its copy plans and pays nothing.**

**State on 30 December 2026: written, and tested on a stand-in and on a real PostgreSQL 16 on our own machine. Never run on Azure.** Test money only.

## What it does for a customer

- **An old backup cannot pay a bill twice unnoticed.** Before each payment is planned, begins, and is sent to the bank, the newest row of the copy must be in
  the ledger with the same hash, and every newer row of the ledger must have reached the copy.
- **A log that was rewritten is found from outside.** Whoever changes a copied row and hashes the rest anew has another hash than the copy.
- **It holds no invoice, name, account or amount.** Per row: the company's id, the position, the row's hash, the hash before it, and when it was copied.

| What it finds | What happens |
|---|---|
| The copy has a row the ledger lacks | No payment: these records were put back from an earlier moment |
| Another hash at the same position | No payment: these are other records, or changed ones |
| The ledger's new rows do not verify | No payment, and they are not copied |
| The server's own role could change the copy, or one of the tables' refusals is off | No payment: such a copy proves nothing |
| The copy does not answer, or not clearly, when a payment is planned or begins | No payment until it does. One that was approved stays approved, and a person tries again. All else goes on |
| It answered when the payment began, and falls silent before the bank is asked | It is asked up to three times, within 20 seconds in all. Its turn behind other companies that are about to pay counts in those 20 seconds, so many at once can mean fewer tries. Still nothing: nothing is sent, and **that payment is over**. It needs a new request and a new signature. A restart of the database server at that moment does this. One that may already be at the bank stays under way, and is looked up there again |
| The copy is behind, or empty | It is filled up, and payments go on |

**Why no answer stops payments.** A payment made without the copy is one no copy knows of. An older ledger put back after that would look like the
newest one, and pay it again. So the copy's hours are the payments' hours: one small server without a standby.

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
| `auditCopy.bicep`, `auditCopy-owner.bicep` | The server, its own subnet, who reaches it, and who administers it |
| `auditCopy-job.bicep` | The job that makes the tables with each new version, and lets a company go on after a restore |
| `cloud/node-host/azure/auditCopy.ts` | The settings, the comparison and the copying |
| `cloud/node-host/azure/auditCopyPg.ts` | A small client of PostgreSQL's protocol |
| `cloud/node-host/azure/auditCopySql.ts`, `auditCopySetup.ts` | Every statement there is, and the job's program |
| `cloud/src/engine/auditCopied.ts` | The place in the engine. Without a copy it does nothing |
| `src/executors/beforeCreate.ts`, `src/airwallex/routedRail.ts` | Where each payment asks it, and where one that did not is refused |

| Setting | |
|---|---|
| `AZURE_AUDIT_COPY_HOST` | `<name>.postgres.database.azure.com` |
| `AZURE_AUDIT_COPY_IDENTITY` | The client id of the server's managed identity |

Neither set: there is no copy. One of them, or a name that starts the same and is none of these: the server does not start (exit 2). Both, in a
container without a managed identity: it does not start either (exit 1). Its log says at each start whether there is one (`node_host_ready`, `audit_copy`).
`test/node-host-azure-audit-copy-server.test.ts` starts the built server with each of these.

**Why a client of our own.** The database [speaks PostgreSQL's protocol only](https://learn.microsoft.com/azure/postgresql/security/security-tls). What
Microsoft offers over HTTP, [Data API builder](https://learn.microsoft.com/azure/data-api-builder/overview), is one more container to run, which holds that same
connection. This repository has no PostgreSQL package, so the three statements the server needs go over some 300 lines of its own: TLS 1.3 with a verified
certificate and name, Entra's token as the password, values beside the statement and never in it, and any answer but the expected one ends the connection.

**Who may do what.** No password exists. The server's role may read, and add a row; the tables take a row only as the next one of its company, linked to
the one before. They refuse a change, a deletion and an emptying themselves, to their owner too. That owner is an identity only the job has.

## Switching it on

1. Add `auditCopy` to `AZURE_PARTS` and run **azure-deploy**, `new version` ([azure.md](../../../docs/azure.md#the-parts)). It has no value to be told. The database takes some minutes to make.
2. The run then starts the job `purser-audit-copy`, which makes the tables, while the server that runs still does. **A server that asks a copy without its tables pays nothing**, so when the job does not succeed the run
   is red and the old server goes on; start it again. Each later version starts the job once more, and nothing that is kept changes.
3. The next payment of each company, or its next action, copies its log from the first row. A ledger that was already old on that day is taken as it is.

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
   planned again, and only step 2 finds it.

## What it does not protect

- **The last moment.** What was written after the last answer from the copy (at most one action, or what was done while the copy was away) is not in it.
  A disk put back to within that moment looks like the newest. That a payment had begun is always in it before the bank is asked. What the last checks note after the copy's answer (a batch's draft read back, an
  account at Airwallex that can be read again) goes there with the next rows.
- **Both put back, or both changed.** Whoever can restore the disk and the database agrees them with each other. The database's owner is the job's
  identity, and [whoever may start that job](https://learn.microsoft.com/azure/container-apps/jobs#permissions) can act as it. Whoever may change the
  resource group can delete the server. Microsoft's own operators are above both.
- **A copy that is lost.** It is filled from the ledger as that is then. A ledger that is older at that same moment is taken for the newest.
- **A stolen server.** Whoever runs code in the server can add rows that follow, which stops payments, and can pay without asking. It cannot take a row back.
- **What a row says.** Only that it is the same one. The records themselves need their own backup.
- **Erasure.** A hash of a row that holds personal data can still count as personal data. Erasing in Purser keeps the log's rows and their hashes as they
  are, so nothing changes here. When a whole company is deleted, its rows stay in this copy, under its random id, until the database is.
- **Two data centres.** One server, locally redundant backups.

## What it costs

List prices for Sweden Central before VAT, from Microsoft's [retail price list](https://prices.azure.com/api/retail/prices), read on 29 December 2026.

| | A month of 730 hours |
|---|---|
| Server B1ms (1 core, 2 GB), 0.0181 euro an hour | 13.21 euro |
| 32 GB storage, the smallest, 0.1248 euro a GB | 3.99 euro |
| Private DNS zone | 0.46 euro |
| Backups of seven days, [up to 32 GB](https://learn.microsoft.com/azure/postgresql/backup-restore/concepts-backup-restore#backup-storage-cost); beyond that 0.0939 euro a GB. How much an idle server makes was not measured | 0 |
| The subnet, its rules, the identity | 0 |
| **Together** | **17.66 euro** (19.41 dollars) |

A row takes about 260 bytes with its index (measured on PostgreSQL 16), so 32 GB is some hundred million rows. The server [starts again by itself seven
days](https://learn.microsoft.com/azure/postgresql/configure-maintain/concepts-limits) after it was stopped; while it is stopped, nobody can pay.

## Switching it off

Take `auditCopy` out of `AZURE_PARTS` and run `new version`: the server is not given the two settings, and payments go on without the comparison, as before. The database is still there and paid for, and in it the
server's role, which nobody uses. Then delete the server `purser-copy-…`, and after it the subnet `copy`, its rules `purser-copy`, the zone, the job and the identity `purser-copy-owner`, which may take images from the registry until then. Deleting the server deletes the copy. Switched on again later, it begins anew.
