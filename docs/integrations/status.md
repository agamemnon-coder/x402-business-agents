# What each connection really does today

Checked against the code on 24 December 2026. This page is stricter than a label: it says where a connection runs, what
proves it, and what is missing. No live service was called to write it. Test money only. No connection approves or pays;
above the limit only the CFO's passkey does.

**Where it runs.** *Cloud*: in Purser Cloud. *Runner*: Purser on the company's own computer. *File*: Purser reads or
writes a file and a person carries it.

**Proof.** A date links to a run against the real service or its test environment. *Stand-in* means the tests use a
copy of the service that Purser wrote; nothing shows that the real one accepts it.

Secrets and app registrations are kept outside this repository. Where a row needs one, this page cannot tell whether it
is set.

## The largest gap

Four messages start only when a runner sends its records to Purser Cloud (`POST /v1/sync`): `approval.needed`,
`payment.paid`, `payment.reopened` and `books.closed`. That covers the webhook, Slack, Teams and the alert "a payment waits".

**A company whose payments run inside Purser Cloud itself gets none of these messages.** Its engine writes the same
records without starting them (`cloud/src/engine/target.ts`). What such a company does get: the message that a payment
was approved, sent to its alert addresses, and security notices, sent to its webhook and by e-mail to its owners. The
pages now say so; the code still has to change.

Two smaller limits. `books.closed` means the year-end closing entry, not a month. A new address waits 24 hours before
it gets messages, unless a second owner confirms it sooner; **Send a test** for Slack and Teams works at once.

## Money

| Connection | What it does today | Runs | Proof | Still needs | What the pages said | Corrected |
|---|---|---|---|---|---|---|
| Airwallex | Pays suppliers from a sandbox account, above the limit after Face ID | Runner; Cloud for sandbox companies | [20 Nov](../runs/2026-11-20-airwallex-soak.md) | A sandbox account and key; OAuth needs Purser's own app | Sandbox | Right |
| Alta (formerly Metal) | Keeps agent limits on a test network and pays there | Runner | [19 Nov](../runs/2026-11-19-alta-series.md) | A testnet address | Testnet | Right |
| Visa via Airwallex Airi | One purchase with a Visa test card | Runner | [14 Nov](../runs/2026-11-14-vic-5.md) | Airi and sandbox keys | Sandbox | Right |
| Agent API (local MCP) | An outside agent asks for a card; the CFO signs each | Runner | [29 Oct](../runs/2026-10-29-agent-api.md) | Sandbox keys | Sandbox | Right |
| T:0 | Copies journal entries out and compares account by account | Runner | [14 Nov](../runs/2026-11-14-t0-readback.md) | A key; the entity is shared | Sandbox | Right |
| Open banking (PSD2) | Nothing: a shape and a stand-in | Tests only | None | A contract with a licensed provider | Planned | Right |

## AI and agents

| Connection | What it does today | Runs | Proof | Still needs | What the pages said | Corrected |
|---|---|---|---|---|---|---|
| MCP server | 15 read tools; 2 more that propose, with a token made to propose. The badge's 17 is both together | Cloud | [How it was checked, 13 and 14 Nov](../connect-claude.md#which-clients-were-verified-and-how) | A token | Live | Right |
| Claude | Reads the books through the MCP server | Cloud | [iOS app, 13 Nov](../connect-claude.md#which-clients-were-verified-and-how) | A token | Live | Right |
| ChatGPT, Cursor, VS Code, Gemini CLI, Windsurf, Microsoft Copilot, GitHub Copilot, Le Chat | Set-up steps for the same server | Cloud | None per client | One recorded try each | Built, not tested live | Right |
| Airwallex test account, read only | Looks up balances and transfers through MCP | Cloud | Stand-in | A gateway bound to the Worker; one recorded read | Built, not tested live | Right |
| A2A | Serves a public card; answers `message/send` for agent passports and supplier agents | Cloud | Stand-in | One outside agent on record | Built, not tested live | Right; being changed elsewhere |
| Slack command, Teams command, ask by e-mail, phone notices ([headless.md](../headless.md)) | Record an ask, never a payment | Cloud | Stand-in | Links made through the API, no screen; secrets for Slack, Teams and notices; subaddressing for the e-mail address | A Slack reply pointed to a settings screen that does not exist | Yes |

## Your own software

| Connection | What it does today | Runs | Proof | Still needs | What the pages said | Corrected |
|---|---|---|---|---|---|---|
| Read API | Reads invoices, suppliers, payments, ledger | Cloud | No dated outside run | A key | Live | Right |
| Webhooks | Signs and sends security notices and a runner's alerts; payment events only after a runner's push | Cloud | Stand-in receiver | An address; the gap above | "A payment is made or the books close", for every company | Yes |
| Webhook retries ([connections.md](../connections.md#webhooks)) | Tries again after 5 and 30 minutes, 2, 6 and 24 hours, then stops and shows it | Cloud | Stand-in receiver | One try with a real receiver | New on 24 December 2026 | New |
| TypeScript and Python SDKs | Read and propose. `purser-client` is on npm; Python is not on PyPI | Your code | Tested in-process | A run against a deployed cloud | Built, not tested live | Right |
| Zapier and Make | Written recipes, no published app | Zapier or Make | None | One try each | Built, not tested live | Right |
| n8n | A node on npm. n8n has not verified it, so it installs on self-hosted n8n only ([n8n's page](https://docs.n8n.io/integrations/community-nodes/installation/), read 24 Dec 2026) | n8n | None | One try in n8n | Built, not tested live; the hub offered a Slack brief as an afternoon's work | Yes |
| Power Automate ([no-code.md](no-code.md)) | A file to import as a custom connector: six calls that read or propose, none that approves | Power Automate | None | One try in Power Automate | New on 24 December 2026: built, not tested live | New |
| Full export | Every record of the company, as files | Cloud | No dated outside run | An owner's sign-in | Live | Right |

## Bookkeeping

These packages are being changed by other sessions; the rows are as the code stands today.

| Connection | What it does today | Runs | Proof | Still needs | What the pages said | Corrected |
|---|---|---|---|---|---|---|
| Moneybird | Sends purchase invoices and journals, with the PDF | Runner | [12 Nov, once](../runs/2026-11-12-moneybird-sandbox.md) | The company's own key | Run once in a sandbox | Right |
| Xero, file | Bills and journals in Xero's columns | File | Not imported on record | A person imports it | Format export | Right |
| Xero, from Purser Cloud | Sends bills as drafts, at most 25 at a time, each once, when a person presses the button | Cloud | Stand-in | Purser's app at Xero | Built, not tested live | Right |
| Xero, from the runner | Sends contacts and draft journals | Runner | Stand-in | The company's own Xero app | Built, not tested live | Right |
| Exact Online, file | Purchases and journals in Exact's columns | File | Not imported on record | A person imports it | Format export | Right |
| Exact Online, connected | The cloud keeps the sign-in; the runner sends the entries | Cloud and runner | Stand-in | Purser's app at Exact, and a runner | The site: "let Purser send them there" | Yes |
| QuickBooks Online | A file with bills. The connection signs in and sends nothing | File; Cloud | Stand-in | Purser's app at Intuit; sending is not built | The console: "Bills to QuickBooks Online". The hub: bills from QuickBooks | Yes |
| Business Central and Odoo | Sends suppliers, invoices and journals | Runner | Stand-in | A trial system | Built, not tested live | Right |
| DATEV ([datev.md](datev.md)) | A month's supplier payments as a file | File, runner | Not imported on record | An adviser imports it | Format export, not tested live | Right |

## Bank and invoice files

| Connection | What it does today | Runs | Proof | Still needs | What the pages said | Corrected |
|---|---|---|---|---|---|---|
| SEPA payment file ([bank-file.md](bank-file.md)) | Writes a signed payment as one pain.001 file | File, runner; a test file in Cloud | Not uploaded to a bank on record | A person uploads it | Format export | Right |
| Bank statement, camt.053 ([camt053.md](camt053.md)) | Reads a statement and matches it to the files Purser wrote. It flags and never pays; the books follow an exact match | File, runner and Cloud | Fixtures | A real statement on record | The hub names the command only | Too small; left |
| Peppol invoice file, and KSeF ([peppol.md](peppol.md)) | Reads the XML and checks it like a PDF | File, runner; Cloud accepts the upload, not yet tried with XML | Published examples | One real invoice | Built, not tested live | Right |
| Peppol network | Nothing | Not built | None | An access point provider | Planned | Right |
| ISO 20022 pacs.008 | Writes one paid invoice as a bank message. No bank sent it | File, runner | Official schema | Nothing | Format export | Right |
| Bank statement file: CAMT.053, MT940 and some banks' CSV ([bank-statements.md](bank-statements.md)) | Ticks off a bill the bank booked, also in the books. Refuses the CSV of bunq, Triodos and Revolut | Cloud, runner | Made-up files | One real file per bank; most CSV layouts are not confirmed by the bank | New on 24 December 2026 (CAMT.053 stood before) | New |

## Messages, mail and sign-in

| Connection | What it does today | Runs | Proof | Still needs | What the pages said | Corrected |
|---|---|---|---|---|---|---|
| Slack and Teams messages | Posts payment events after a runner's push | Cloud | Stand-in | A webhook from the company's own Slack app or Teams workflow; the gap above | For every company, also when "the month closes" | Yes |
| Alerts (e-mail, Slack, Teams, ntfy) | Tells when a payment was approved; when one waits, only after a runner's push | Cloud | Stand-in | A key for the e-mail service; the gap above | "The next payment that waits is announced there"; an example with a Teams address that no longer works | Yes |
| WhatsApp alerts | The API takes a number; the console's form does not offer it | Cloud | Stand-in | Twilio's keys and a place in the form | The hub and the owner's guide listed it as a choice | Yes |
| Invoices by e-mail | Files the PDFs sent to the company's own address | Cloud | Stand-in. The mail domain is routed since 18 December ([cloud.md](../cloud.md)); no forwarded invoice on record | The company's address rule and its recorded agreement | "No mail domain is routed yet": too small | Yes |
| Bills from Dropbox, Google Drive, OneDrive, SharePoint, Gmail and Outlook ([bills-from-folders.md](bills-from-folders.md)) | Reads new bills from one chosen folder or label, each once; mail always waits for a person | Cloud, off until set up | Stand-in | Purser's app at each vendor; for Google also a yearly security assessment | New on 24 December 2026: built, not tested live | New |
| Google Workspace and Microsoft 365 | Fetches invoices from Gmail, Drive, Outlook and OneDrive; writes a list to Sheets | Runner | Stand-in | The company's own app at Google or Microsoft | Built, not tested live | Right |
| Calendar link, and Google Sheets and Excel ([feeds.md](feeds.md)) | Shows due bills or the invoice list, to read only, without account numbers | Cloud | Tested in-process | One try in each app | New on 24 December 2026: built, not tested live | New |
| Sign in with Google, Microsoft, GitHub, Apple | Signs a person in to read. Approving still takes the passkey | Cloud | Stand-in | Purser's app at each | Built, not tested live | Right |

## Room for new rows

**Not on this page yet.** Add a row to the table it belongs to when the code is merged, with the label "built, not
tested live" until a dated run is linked. Then remove its line here.

<!-- NEW ROWS: chat -->
- Google Chat, Discord and Telegram.

## Facts that age

Read on the vendors' own pages on 24 December 2026.

| Fact | Source |
|---|---|
| Office 365 connectors in Teams stopped working between 18 and 22 May 2026. Workflows replace them. | [Microsoft](https://devblogs.microsoft.com/microsoft365dev/retirement-of-office-365-connectors-within-microsoft-teams/) |
| The Teams template is called "Send webhook alerts to a channel". | [Microsoft](https://support.microsoft.com/en-us/workflows/send-messages-in-teams-using-incoming-webhooks) (search result) |
| Slack still offers incoming webhooks, made in a Slack app, one channel each. | [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) |
| Xero's narrower scopes apply to apps made since 2 March 2026; Purser asks for `accounting.invoices`, `accounting.contacts` and `accounting.manualjournals`. | [Xero](https://developer.xero.com/faq/granular-scopes) (search result) |
| Cloudflare delivers `name+anything@` to the rule of `name@` only when subaddressing is on. | [Cloudflare](https://developers.cloudflare.com/changelog/post/2025-07-21-subaddressing/) (search result) |

Not checked again: the Google and Microsoft scope names in [workplace.md](workplace.md). The permissions for logos are
in [logo-permissions.md](../evidence/logo-permissions.md); this page shows none.
