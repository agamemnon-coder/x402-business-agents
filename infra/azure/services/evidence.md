# The ledger that only grows

A payment's proof in Azure Confidential Ledger: when a payment is paid, Purser writes its hash in a ledger that only grows. No line of it is changed or taken away
afterwards: not by Purser, not by whoever runs the server, and by Microsoft's own description not by Microsoft. The ledger as a whole can be deleted, and another made
under its name. So one thing has to be done by the reader, early: **[note three things](#note-it-now-outside-purser) where Purser cannot reach them.**
Test money and made-up invoices only. Nothing of it was deployed yet, and no real ledger has answered this code.

Code: `cloud/node-host/azure/evidence*.ts`. Template: `evidence.bicep`. The check on your own computer: `cloud/scripts/evidenceCheck.ts`.

## What it does for a customer

Purser already signs its books: above the CFO's limit a passkey signs `terms_sha256`, the audit log is a chain of hashes with signed checkpoints, and a
dossier carries the company's signature. But Purser holds those keys and those books, so on its own word it could sign a rewritten past.
This is a copy whose lines it cannot rewrite.

- **One entry for each payment of an invoice**, a few minutes after it is paid, and **one a day** for each company whose logs went on, after the
  daily run at 03:17 UTC. An invoice that is paid again after its payment came back gets a second entry: that is another payment, with an approval of its own.
- **Hashes only.** An entry is `{"v","id","sha256"}`. No name, amount, account number, company or invoice number leaves Purser. `sha256` is the hash
  of the facts Purser keeps: the company's and the payment's id, the hash of the exact terms, of each passkey signature that approved them (none, where Purser's code approved the payment within a limit that nobody signed) and of each invoice file, and the ids and status of the payouts
  [its dossier lists](#which-payouts). The amount and currency of each payout have to be those of the terms, or no facts are stated. For a day: how long the audit log is and the hash of its last row, and the newest signed checkpoints.
- **The receipt** the ledger gives is checked by Purser's own code and kept. The company can take it along as a file.

## Two checks, and whom they catch

**Purser's own**: `GET /v1/evidence-ledger/{payment}?company=<your company's id as you noted it>`. **On your own computer**, without asking Purser:

```sh
PURSER_EVIDENCE_TOKEN=... npx tsx cloud/scripts/evidenceCheck.ts proof.json --fingerprint <certificate_sha256> \
  --company <t_...> --payment <P-...> --dossier dossier.json
```

The token is that of somebody with the role Reader in the ledger, for its list. Both answer `verified`, `not verified` or `not known`, with each step in words. `verified` takes all that is
asked for here; with anything missing the answer is `not known`.

The table is about a payment that was written, and that somebody wants to rewrite afterwards: to change any of what `verified` names, below.

| Who | Purser's own check | The check on your computer |
|---|---|---|
| **writes in the database, and nowhere else** | Never verified: not verified, not known, or no such proof | Never verified: not verified, or not known |
| **controls Purser's server** | Not caught: it is their server's answer | Never verified: not verified, or not known |
| **controls the server and can put another ledger in the place of this one** | Not caught | Never verified: not verified, or not known |
| **Microsoft, together with whoever controls the server** | Not caught | Not caught |

Each cell has one test, which reads it from this page (`test/azure-evidence.test.ts`). Another ledger can be put in this one's place by an owner of the subscription; by setting another name, also by
whoever controls the server.

**What `verified` says** is one sentence, and the answer gives it whole: that Purser's books (or the dossier you gave) have the same exact terms, passkey signatures that approved them where a person signed, payouts as far as the
payment's dossier lists them (the ids, amount, currency and status of each) and invoice files as the first entry about this payment of this company in the ledger with this certificate. The payment at the head of a dossier has to be the
one in its terms. Nothing else in it is compared, so check the dossier itself as well (`npm run dossier -- --verify`, with the company's key). What a security key signed is in neither. So `verified` does not say that the payment was right or that a bank moved
money, when it was (a receipt holds an order and no time), or that nothing was left out. What was false before it was written, in the first minutes, during an outage, or before what a disaster lost is written again, stays false.

**One dossier in the file.** Give the answer of `GET /v1/engine/proposals/{payment}/dossier` as it came, or the dossier alone, which is what `npm run dossier` takes. A file with anything beside it, with
a field twice, or with one named `__proto__` at any depth, which a program can pass over without a word, is `not known`: two readers of it could see two payments.

<a id="which-payouts"></a>**Which payouts.** Those the payment's dossier lists: the one under the request id in its terms, and one sent in the place of that one, which names it. A payout in the books that names neither is
seen by neither check, also when it carries this payment's approval or its invoice number, so `verified` does not say that nothing more was paid for that invoice.

**A payment that came back** after it was written is not verified any more, and the answer says what its payout was then and is now. Nor is one whose dossier lists a payout more than were written: the answer says so, and
cannot say whether it was rightly sent again or put in by somebody.

**After a disaster** Microsoft builds the ledger up again, with a new certificate. Purser's own check goes on. On your computer the answer is `not known`, with that reason, since nobody can tell it there from another
ledger; the lines above it still hold for the file. Note the new certificate beside the old one, for what is paid from then on.

**A payment signed in a batch, or approved by Purser's code within a limit that a person signed**, is `not known` on your computer: that signature is in another dossier. Purser's own check reads both, and its
answer names the other one.

**A payment that nobody signed.** Within a limit that nobody signed, such as a trial company's default one, Purser's code approves a payment and no person does. It can be `verified` in both checks, and the answer then says that no person's
signature approved it.

**A day's entry** is compared by Purser's own check alone: the rows of the audit log, its signed checkpoint, and the security events up to theirs, hashed again. The answer names each part. Purser keeps only the
newest checkpoint of the audit log where this part can read it, so for an older day it says that this one was not compared; the rows it signs were. Logs rewritten to another length get an entry of their own
under another ref, and nothing here finds that: keep the file of a day's proof. On your computer its answer is `not known`, and its facts are what an auditor lays beside the audit log.

## Note it now, outside Purser

`GET /v1/evidence-ledger` shows `certificate_sha256`, the fingerprint of the ledger's certificate, and `company`, your company's id. Write both down in a place Purser's operator cannot change, and with each payment you
approve its id. Do not take them later from a file, a dossier or a page that you want to check: whoever made that wrote them in it. Keep the file of each payment's proof
(`GET /v1/evidence-ledger/{payment}/proof`) as well.

## What it does not protect

- **The ledger as a whole.** An owner of the subscription can delete it, with everything in it and for good. After that no check on your computer says `verified` any more.
- **Whom somebody lets in.** The server's identity may add entries; so could somebody who takes it over. They could write an entry first under
  a payment's id: Purser then shows `differs`, and its own is never called proved. It reads the ledger's list as far as its own entry before it says so.
- **Who may guess.** Whoever reads the ledger and knows a company's internal id could work out that a payment with a certain number exists. Whoever has a proof's file could try amounts against the hash of the
  terms, if they know everything else in the terms.
- **The hardware.** Purser trusts the certificate Microsoft's identity service names, and does not check the attestation of the nodes.

## Written once

The entry follows from the books, so it is the same one after a crash. Before writing, Purser reads the ledger's list to its end: from the beginning after each start, and from
there on as it grows. It keeps that list in memory, about 260 bytes an entry, so a very full ledger makes the first round and the first check after a start slow. When an answer
is lost, it waits two minutes, looks, and writes only what is not in there. That holds for one server at a time, as everything here does
(the lease, `docs/node-host.md`). After a disaster at Microsoft's the ledger is built up again
from a copy that can be some minutes old: Purser then reads it from its beginning and writes again what was lost. If a ledger keeps a write under way for over an hour and then takes it in after all, the same entry can stand in it twice; the
first counts.

**No payment waits for the ledger.** This part has a clock of its own, and a ledger that is slow or away holds up nothing. It does read the company's books, and those are the engine's that pays: a dossier for each payment
it notes or checks, and the whole audit log for a day's entry. While it makes one the server does nothing else, for longer the longer the log is, and a payment due in that moment comes after it. It is the same dossier as
anybody's who asks for one, and making it can also write the company's signed checkpoint when that is due. While the ledger is away, entries wait in the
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

It is the last of the twenty-two parts: it costs more than four times any other. [What you have without it](../../../docs/azure.md#without-the-ledger-of-proofs).

1. An owner registers the provider once, `az provider register --namespace Microsoft.ConfidentialLedger`; it is in the one command for all of them ([azure.md](../../../docs/azure.md#to-deploy)).
2. Add `evidence` to `AZURE_PARTS`, with `"evidence": { "administrator": "<object id>" }` in `AZURE_PARTS_VALUES`: a person or a group in Entra, never the server. The what-if shows the price before you approve.
   Run **azure-deploy**, `new version`. Microsoft's pages say that only an owner of the subscription can make a ledger; whether the deployment's identity, Contributor on the group, is enough was not tried. If Azure refuses
   it, the run stops with the old server still running, and this part cannot be switched on by the workflow as it is: take it out of `AZURE_PARTS` again.
3. An owner sets the lock against deleting by mistake, which the deployment's identity may not:
   `az lock create --name the-proofs-stay --lock-type CanNotDelete --resource-group purser-azure --resource-type Microsoft.ConfidentialLedger/ledgers --resource-name <name>`
4. The server gets `AZURE_EVIDENCE_LEDGER` (the name) and `AZURE_EVIDENCE_IDENTITY` (the client id of its managed identity) in the same run. Half set, wrong or misspelled, it does not start.
5. The `certificate_sha256` and the company's id that `GET /v1/evidence-ledger` shows are given to each company and its auditor on the first day, to keep themselves. A page of
   Purser's own is not enough: Purser can change it.

## Switching it off

Take `evidence` out of `AZURE_PARTS` and run `new version`: nothing is written any more, the routes are gone, and payments go on as before. What was written
stays, and so does the bill, until the ledger is deleted. The server's right to add entries stays as well: the ledger keeps its own list, which only its administrator changes, in the ledger. **Deleting it deletes every proof in it for good**; take the companies' files out first. Switched
on again with the same ledger, Purser writes what was paid in between. While it is off, the facts of a company that is deleted meanwhile stay in the cloud's
database until it is on again: hashes and ids, in `evidence_entries` and `evidence_looked`. With another ledger's name set, what was not proved yet goes into that one; earlier
proofs are then checked by their file.
