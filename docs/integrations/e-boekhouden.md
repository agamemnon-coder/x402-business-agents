# e-Boekhouden.nl

**Label: built, not tested live.** Built from e-Boekhouden.nl's own OpenAPI file for its REST API v1
(`https://api.e-boekhouden.nl/openapi/v1.json`, read 24 December 2026). It ran only against a stand-in
(`test/fakes/eboekhouden.ts`), which checks each request against that file.

## What it does

Reads the ledger accounts, suppliers and open bills. Writes suppliers, bills, payments and journal
entries, and reads each bill and payment back. A difference goes to a person. A credit note is a person's work there.

- e-Boekhouden.nl has **no draft**: each booking counts at once, and this interface cannot change or remove one.
- Euro only, because the interface names no currency. The PDF stays in Purser: it takes no attachment.
- An account number read there never makes a payee: [what holds for every package](books.md#what-holds-for-every-package).

## Connect

1. Make an API token in e-Boekhouden.nl.
2. Set `ERP_EBOEKHOUDEN_TOKEN` and the settings `npm run erp -- list` names, on the computer that runs Purser.
3. `npm run erp -- sync --connector eboekhouden --dry-run` shows the requests and sends nothing. Then `--live`, in a trial
   administration first.

## To prove in a trial administration first

- The row of a payment: taken from the interface's error codes, not from an example.
- The sign of a journal row: not documented. No journal entry is sent until you set it.

**To sign up for:** an e-Boekhouden.nl account (a trial will do) and an API token.
