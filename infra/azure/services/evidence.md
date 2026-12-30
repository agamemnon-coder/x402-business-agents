# The ledger nobody can rewrite

A payment's proof in Azure Confidential Ledger: when a payment is paid, Purser writes its hash in a ledger that only grows. Nobody can
change or take away a line of it: not Purser, not whoever runs the server, and by Microsoft's own description not Microsoft either.
Test money and made-up invoices only. Nothing of it was deployed yet, and no real ledger has answered this code.

Code: `cloud/node-host/azure/evidence*.ts`. Template: `evidence.bicep`. The check for anyone: `cloud/scripts/evidenceCheck.ts`.

## What it does for a customer

Purser already signs its books: the CFO's passkey signs `terms_sha256`, the audit log is a chain of hashes with signed checkpoints, and a
dossier carries the company's signature. But Purser holds those keys and those books, so on its own word it could sign a rewritten past.
This is the copy it cannot rewrite.

- **One entry for each paid payment**, a few minutes after it is paid, and **one a day** for each company whose logs went on, after the
  daily run at 03:17 UTC.
- **Hashes only.** An entry is `{"v","id","sha256"}`. No name, amount, account number, company or invoice number leaves Purser. `sha256` is the hash
  of the facts Purser keeps: the hash of the exact terms, of the passkey's signature, of the invoice file, and the ids of the payment and its payout. For
  a day: how long the audit log is and the hash of its last row, and the newest signed checkpoints.
- **The receipt** the ledger gives is checked by Purser's own code and kept. The company can take it along as a file.
- **A check at any time.** `GET /v1/evidence-ledger/{payment or invoice}` answers `verified`, `not_verified` or `not_known`, with each step in
  words. It compares what was written with what Purser's books say now, and asks Microsoft and the ledger again.

Anyone can check the file without asking Purser, with the ledger's name from Purser's own page:

```sh
npx tsx cloud/scripts/evidenceCheck.ts proof.json --ledger <name> --dossier dossier.json
```

An auditor with the role Reader in the ledger adds `--read-ledger`, which also looks whether anything else was written about the same payment earlier.

## What "verified" shows, and what it does not

It shows that the ledger with this name took in these hashes, and that Purser's books still have the same ones: the same terms, signature,
payout and invoice file.

It does not show:

- **that the payment was right**, or that a bank moved money. It says what Purser's books said.
- **when it was.** A ledger's receipt holds no time, only an order. The times on the page are Purser's own.
- **that nothing was left out.** A payment Purser never wrote down is not there to be found. The day's hash of the whole audit log is what an
  auditor lays beside the log.
- **that there is only one statement**, when only the file is looked at. The ledger's list tells (`--read-ledger`, and Purser's own check).
- **that the ledger's hardware is what Microsoft says it is.** Purser trusts the certificate Microsoft's identity service names, and does not
  check the attestation of the nodes.

## What it does not protect

- **The ledger as a whole.** An owner of the subscription can delete it, with everything in it and for good. Purser then writes nothing in one of the same
  name, says so in its log (`evidence_ledger_replaced`), and no check says verified. Receipts that companies took along can then be checked only
  against the certificate they noted earlier (`--certificate`).
- **A lie from the start.** What is false when it is written stays false, and stays.
- **Whom somebody lets in.** The server's identity may add entries; so could somebody who takes it over. They could write an entry first under
  a payment's id: Purser then shows `differs`, and never a second one.
- **Who may guess.** Whoever reads the ledger and knows a company's internal id could work out that a payment with a certain number exists. Nothing more.

## Written once

The entry follows from the books, so it is the same one after a crash. Before writing, Purser reads the ledger's list to its end. When an answer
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
5. The ledger's name, and the `certificate_sha256` that `GET /v1/evidence-ledger` shows, belong on a page of Purser's that others can read.

## Switching it off

Take the two settings away and start the server again: nothing is written any more, the routes are gone, and payments go on as before. What was written
stays, and so does the bill, until the ledger is deleted. **Deleting it deletes every proof in it for good**; take the companies' files out first. Switched
on again with the same ledger, Purser writes what was paid in between. While it is off, the facts of a company that is deleted meanwhile stay in the cloud's
database until it is on again: hashes and ids, in `evidence_entries` and `evidence_looked`. With another ledger's name set, what was not proved yet goes into that one; earlier
proofs are then checked by their file.
