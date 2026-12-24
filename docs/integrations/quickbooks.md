# QuickBooks Online: bills and payments from your own computer

**Label: built, not tested live.** Built from Intuit's guides, its published schema and its sample code (Accounting API v3,
minor version 75, read 24 December 2026). It ran only against a stand-in (`test/fakes/quickbooks.ts`), never against an
Intuit sandbox company. Intuit has no Dutch edition.

The **Connect QuickBooks** button in Purser Cloud is another thing: it signs in and sends no bills yet
([quickbooks-plan.md](quickbooks-plan.md)).

## What it does

Reads the accounts, suppliers and open bills. Writes suppliers, bills, payments and journal entries.

- QuickBooks has **no draft** for these: each counts at once. A payment here is a booking; it moves no money.
- Each write carries Intuit's `requestid`, so a repeat gives the first answer, and Purser's own mark as well.
- QuickBooks keeps no IBAN, so an open bill read there always goes to a person in Purser.
- An invoice number of more than 21 characters does not fit in QuickBooks.

## Connect

1. Make an app at Intuit and approve it once for your company, which gives a refresh token and a company id.
2. Set `ERP_QUICKBOOKS_CLIENT_ID`, `ERP_QUICKBOOKS_CLIENT_SECRET`, `ERP_QUICKBOOKS_REFRESH_TOKEN`,
   `ERP_QUICKBOOKS_COMPANY_ID` and the settings `npm run erp -- list` names, on the computer that runs Purser.
3. `npm run erp -- sync --connector quickbooks --dry-run` shows the requests and sends nothing. Then `--live`: it talks to
   Intuit's sandbox unless `ERP_QUICKBOOKS_ENVIRONMENT=production`.

**To sign up for:** a developer account at Intuit; keys for real companies come after its questionnaire.
