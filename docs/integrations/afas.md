# AFAS Profit

**Label: built, not tested live.** Built from AFAS's published OpenAPI files, samples and help pages (`docs.afas.help`,
read 24 December 2026). It ran only against a stand-in (`test/fakes/afas.ts`), never against an AFAS environment.

## What it does

Reads the ledger accounts, creditors and what is open per bill. Books bills, payments and journal entries.

- AFAS has **no draft** here: a booking counts at once. A bill goes in **blocked for payment**, so AFAS does not pay what
  Purser pays.
- A booking without an answer is never sent again: a call to AFAS can still finish later. A person looks.
- A creditor must already be in AFAS: Purser looks one up and never makes one.
- Refused, for a person to book: reverse-charged VAT, another currency than the euro, and an invoice number of more than
  12 characters.
- AFAS lists no BIC, so an open bill read there always goes to a person in Purser.

## Connect

1. Ask your AFAS administrator for an app connector (client id and secret) with Profit_Accounts, Profit_Creditor,
   Profit_Creditor_Invoices, Profit_Transactions and FiEntries.
2. Set `ERP_AFAS_CLIENT_ID`, `ERP_AFAS_CLIENT_SECRET`, `ERP_AFAS_SUBSCRIBER` and the settings `npm run erp -- list` names,
   on the computer that runs Purser.
3. `npm run erp -- sync --connector afas --dry-run` shows the requests and sends nothing. Then `--live`: it talks to your
   AFAS **test** environment unless `ERP_AFAS_ENVIRONMENT` names another.

## To prove in the test environment first

AFAS's schema and its samples differ on a booking's entry number; this follows the samples. How a creditor's line shows
in Profit_Transactions is not documented: when none is found, the bill goes to a person.

**To sign up for:** nothing for your own AFAS. To offer this to other companies, AFAS points to its paid programme for
suppliers.
