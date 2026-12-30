# The ledger that only grows

A payment's proof in Azure Confidential Ledger: when a payment is paid, Purser writes its hash in a ledger that only grows. Nobody can
change or take away a line of it: not Purser, not whoever runs the server, and by Microsoft's own description not Microsoft either.
The ledger as a whole can be deleted, and another made under its name. So one thing has to be done by the reader, early:
**[note its name, its certificate and your company's id](#note-it-now-outside-purser) where Purser cannot reach them, and each payment's id when you approve it.**
Test money and made-up invoices only. Nothing of it was deployed yet, and no real ledger has answered this code.

Code: `cloud/node-host/azure/evidence*.ts`. Template: `evidence.bicep`. The check for anyone: `cloud/scripts/evidenceCheck.ts`.

## What it does for a customer

Purser already signs its books: the CFO's passkey signs `terms_sha256`, the audit log is a chain of hashes with signed checkpoints, and a
dossier carries the company's signature. But Purser holds those keys and those books, so on its own word it could sign a rewritten past.
This is a copy whose lines it cannot rewrite.

- **One entry for each payment of an invoice**, a few minutes after it is paid, and **one a day** for each company whose logs went on, after the
  daily run at 03:17 UTC. An invoice that is paid again after its payment came back gets a second entry: that is another payment, with a signature of its own.
- **Hashes only.** An entry is `{"v","id","sha256"}`. No name, amount, account number, company or invoice number leaves Purser. `sha256` is the hash
  of the facts Purser keeps: the hash of the exact terms, of the passkey's signature, of the invoice file, and the ids of the payment and its payout. For
  a day: how long the audit log is and the hash of its last row, and the newest signed checkpoints.
- **The receipt** the ledger gives is checked by Purser's own code and kept. The company can take it along as a file.
- **A check at any time.** `GET /v1/evidence-ledger/{payment or invoice}` answers `verified`, `not_verified` or `not_known`, with each step in
  words, and `about`: which payment, of which company, over which terms. It compares what was written with what Purser's books say now, and asks Microsoft and the ledger again.
  Ask by the payment's own id (`P-1001`). An invoice's leads to the payment the books name for it today, and after a second payment that is another one.

Anyone can check the file without asking Purser, with what was noted before:

```sh
npx tsx cloud/scripts/evidenceCheck.ts proof.json --ledger <name> --fingerprint <certificate_sha256> \
  --company <t_...> --payment <P-...> --dossier dossier.json
```

It says first which payment, of which company and over which terms the file is about. What was not given is not compared, and the answer names it: without
`--company` and `--payment` it holds for the ids that whoever made the file wrote in it, without
`--dossier` nothing is said of Purser's books, without `--fingerprint` it is held to whatever ledger has the name today. An auditor with the role
Reader in the ledger adds `--read-ledger`, which also looks whether anything else was written about the same payment earlier. The ledger is searched by those two
ids, so without both of them that answer is "not known".

## Note it now, outside Purser

`GET /v1/evidence-ledger` shows the ledger's name, `certificate_sha256`, the fingerprint of its certificate, and `company`, your company's id. Write the three down in a
place Purser's operator cannot change, and with each payment you approve its id. Do not take them later from a file, a dossier or a page that you want to check. The file of a payment's own proof, kept from
the day it was paid, is the strongest: it has all of them in it, and what was written about that payment first. Everything about rewriting the past rests on that:

| Who wants to rewrite a payment that was written | Purser's own check, by the payment's id | The check on your computer, with everything you noted |
|---|---|---|
| Whoever changes the database, the books and what this part keeps in it, and nothing else | never verified: not verified, or not known | not verified, with a dossier of the rewritten payment |
| Whoever controls Purser's server | **says what they want: it is their server's answer** | not verified **with `--company`, `--payment` and `--read-ledger`**. They can write a second entry about the same payment, and its file alone verifies |
| The same, and you did not note which payment and which company it was | **says what they want** | **verified**, for a second entry under another payment's id or another company's. Without the two ids `--read-ledger` says not known |
| Whoever controls the server and can put another ledger in the place of this one (the owner of the subscription; or anybody, by setting another name) | **verified** | not verified: another name, or not the certificate you noted |
| The same, and you noted nothing | **verified** | **verified** |

The rows are in tests as they are. In the first, the order of what came first is read from the ledger and kept in the server's memory, never in the database; and what is kept under a payment's name is held
to that payment and that company each time. In the others, Purser does keep the first certificate it saw, and writes nothing in a ledger that was put in its place (`evidence_ledger_replaced` in its
log, and its own check says not verified). But that memory is in the server's own database, and is gone when somebody empties it.

The ledger gets a new certificate when Microsoft builds it up again after a disaster. Then the check says that it is not the one you noted, and which two reasons
that can have. A proof's file from before still holds against the certificate you noted.

## What "verified" shows, and what it does not

It shows that the ledger with this name and certificate took in these hashes, and that Purser's books still have the same ones: the same terms, signature,
payout and invoice file. The second half is only looked at with a dossier when the file is checked on your own computer. It holds for the payment with exactly this id, of exactly this company.

For a day's entry the answer says what was compared: the rows of the audit log, its signed checkpoint, and the security events up to theirs, hashed again. Purser keeps only the
newest checkpoint of the audit log where this part can read it, so for an older day it says that this one was not compared; the rows it signs were. A day's entry goes by how far the logs were, so logs that were rewritten to another length have an entry of their own, and
`--read-ledger` finds nothing before it. Keep the file of a day's proof, or note its ref (`log-...`, given as `--payment`).

It does not show:

- **that the payment was right**, or that a bank moved money. It says what Purser's books said.
- **that it stayed paid.** A payment that came back later keeps its proof: what was written then is still so.
- **when it was.** A ledger's receipt holds no time, only an order. The times on the page are Purser's own.
- **that nothing was left out.** A payment Purser never wrote down is not there to be found. The day's hash of the whole audit log is what an
  auditor lays beside the log.
- **that there is only one statement**, when only the file is looked at. The ledger's list tells (`--read-ledger`, and Purser's own check).
- **that the ledger's hardware is what Microsoft says it is.** Purser trusts the certificate Microsoft's identity service names, and does not
  check the attestation of the nodes.

## What it does not protect

- **The ledger as a whole.** An owner of the subscription can delete it, with everything in it and for good. Receipts that companies took along can then be checked only
  against the certificate they noted earlier (`--fingerprint`, or `--certificate` with the certificate itself).
- **You from Purser's own answer.** `GET /v1/evidence-ledger/{id}` is answered by Purser's server. It is a convenience, and no proof against whoever runs it.
- **A lie from the start.** What is false when it is written stays false, and stays.
- **Whom somebody lets in.** The server's identity may add entries; so could somebody who takes it over. They could write an entry first under
  a payment's id: Purser then shows `differs`, and its own is never called proved. It reads the ledger's list as far as its own entry before it says so.
- **Who may guess.** Whoever reads the ledger and knows a company's internal id could work out that a payment with a certain number exists. Nothing more.

## Written once

The entry follows from the books, so it is the same one after a crash. Before writing, Purser reads the ledger's list to its end: from the beginning after each start, and from
there on as it grows. It keeps that list in memory, about 260 bytes an entry, so a very full ledger makes the first round and the first check after a start slow. When an answer
is lost, it waits two minutes, looks, and writes only what is not in there. That holds for one server at a time, as everything here does
(the lease, `docs/node-host.md`). After a disaster at Microsoft's the ledger is built up again
from a copy that can be some minutes old: Purser then reads it from its beginning and writes again what was lost. If a ledger keeps a write under way for over an hour and then takes it in after all, the same entry can stand in it twice; the
first counts.

**No payment waits for it.** It has a clock of its own and is not asked by the engine that pays. While the ledger is away, entries wait in the
cloud's database (`evidence_ledger_away`, once an hour, with how many), and are written in their order when it is back.

## Where the data is

In Sweden Central, and by Microsoft's own copying in Sweden South, its paired region; that cannot be switched off. The ledger is of the kind `Private`: encrypted
on Azure's disks. There is no private endpoint and no firewall for this service. When a company is deleted, Purser deletes its facts and receipts;
the hashes stay in the ledger, and nobody can say any more what they are of.

## What it costs

| | List price, US dollars, Sweden Central |
|---|---|
| The ledger, for as long as it is there | 0.1612 an hour: **117.68 a month** of 730 hours |
| Storage | the first 100 GB are in that price, by Microsoft's price page; then 0.208 a GB a month. An entry is about 200 bytes |

Read on 30 December 2026 from `https://prices.azure.com/api/retail/prices` (service "Azure confidential ledger", valid from 1 April 2026), before
VAT. It costs the same with no payment in it. In North Europe it is 0.149 an hour, 108.77 a month. The limits: two ledgers in a subscription, 8 KiB an
entry, 5,000 collections; Purser uses one collection for all companies.

## Switching it on

1. An owner registers the provider once: `az provider register --namespace Microsoft.ConfidentialLedger`.
2. An owner applies `evidence.bicep`. Microsoft's pages say that only an owner of the subscription can make a ledger; whether the deployment's identity,
   Contributor on the group, is enough was not tried. `administratorId` is a person or a group, never the server.
3. An owner sets the lock against deleting by mistake, which the deployment's identity may not:
   `az lock create --name the-proofs-stay --lock-type CanNotDelete --resource-group purser-azure --resource-type Microsoft.ConfidentialLedger/ledgers --resource-name <name>`
4. The server gets `AZURE_EVIDENCE_LEDGER` (the name) and `AZURE_EVIDENCE_IDENTITY` (the client id of its managed identity). Half set, wrong or misspelled, it does not start.
5. The ledger's name, the `certificate_sha256` and the company's id that `GET /v1/evidence-ledger` shows are given to each company and its auditor on the first day, to keep themselves. A page of
   Purser's own is not enough: Purser can change it.

## Switching it off

Take the two settings away and start the server again: nothing is written any more, the routes are gone, and payments go on as before. What was written
stays, and so does the bill, until the ledger is deleted. **Deleting it deletes every proof in it for good**; take the companies' files out first. Switched
on again with the same ledger, Purser writes what was paid in between. While it is off, the facts of a company that is deleted meanwhile stay in the cloud's
database until it is on again: hashes and ids, in `evidence_entries` and `evidence_looked`. With another ledger's name set, what was not proved yet goes into that one; earlier
proofs are then checked by their file.
