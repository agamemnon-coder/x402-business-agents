# Your calendar and your spreadsheet

Two read-only links an owner makes in Purser Cloud: one shows what is due in a calendar, one gives a spreadsheet the
invoice list. A link only reads. It never approves, pays or changes anything, and an owner stops it at any time. Test
money only until a company goes live.

Status: **built, not tested live**. The files and every refusal are tested against Purser Cloud in-process
(`test/cloud-feeds.test.ts`). Nobody has opened them in Google Sheets, Excel, Google Calendar, Outlook or Apple Calendar yet.

## Calendar

1. In Purser Cloud: Connections, Calendar and spreadsheet, **Make a calendar link** (Face ID). Copy it: it is shown once.
2. In your calendar, add a calendar from a URL (Outlook: subscribe from the web) and paste the link.

Each open invoice is an all-day event on its due day: `EUR 1,234.50 to pay`, with a link to Purser Cloud. A paid invoice
is marked cancelled and leaves after 30 days. The calendar holds at most 500 invoices, from a year back to 400 days ahead,
and says how many more there are.

**Suppliers' names are off** unless the owner ticks them. A calendar service reads the file on its own servers, and a
calendar is often shared: decide who may see whom you pay. Account numbers are never in it. How often a calendar reads a
link again is up to that calendar.

## Google Sheets

1. In Purser Cloud: Connections, Calendar and spreadsheet, **Make a spreadsheet link** (Face ID).
2. Paste the line it shows into an empty cell: `=IMPORTDATA("https://<host>/v1/feeds/…/invoices.csv")`.

**Everyone who can open the spreadsheet can see this link** and can read your invoice list with it, also outside the
spreadsheet and until you stop the link. Share the sheet only with people who may see that. To share figures more widely,
copy the values into another sheet. Google reads it again about every hour while the sheet is open
([Google](https://support.google.com/docs/answer/12188454)).

## Excel

Excel needs no link: it signs in with a key.

1. In Purser Cloud: Settings, API keys, make a key with the scope **read**.
2. In Excel: Data, From Web, URL `https://<host>/v1/invoices.csv`. Choose **Basic**, user name `purser`, the key as password.

This is the safer way: the address alone opens nothing. Do not put the key into the address or into an advanced header
field: it would then stand in the query itself. Excel asks for the sign-in through Power Query's own credential window
([Microsoft](https://learn.microsoft.com/en-us/power-query/connectors/web/web)); before you send the workbook to someone,
check that it asks them for a key of their own.

## What is in the list

`invoice_number, supplier, amount, currency, due_day, status`: at most 10,000 invoices, those due last first; a last line
says so when there are more. No account number, no document, no note. A text that a spreadsheet would run as a formula gets
an apostrophe in front.

## What keeps a link safe

| | |
|---|---|
| Making and stopping one | A signed-in owner with a fresh passkey check; never a key. Every owner is told, and it is in the security events. |
| The link | 256 random bits, shown once. Purser keeps only its SHA-256, so nobody can look it up again: make a new one. |
| How many | 3 live links of each kind per company. |
| When its maker leaves | A link stops by itself, in the same step, when the owner who made it is deactivated, gets another role or is erased. The other owners are told, so one of them can make a new one. Links other owners made stay. |
| A wrong, stopped or closed company's link | The same answer 404, always. |
| Guessing | 20 wrong links a minute per address, then 429. One link is read at most 120 times an hour. |
| Logs | Purser's logs show `{token}`, never the token. |
| Storing on the way | `cache-control: private, no-store`, no referrer, not for search engines. |

Whoever has a link can read its file: treat it as a password. Lost one, or somebody who had it left? Stop it and make a new one.

Code: `cloud/src/feeds.ts`, `cloud/src/feedFiles.ts`, `cloud/src/automationRoutes.ts`.

See also: [all the ways to connect](README.md).
