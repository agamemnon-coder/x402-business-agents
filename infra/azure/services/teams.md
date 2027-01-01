# Microsoft Teams, Outlook, Word, Excel and PowerPoint: what waits for me, and invoices in with one press

One app of Purser's own for the owner or CFO of a small company: a tab with what waits and what is held, and each invoice as paper with what was checked,
in Teams, in Outlook and in the Microsoft 365 app; one message in Teams per payment that is kept up to date; and a pane in Outlook, Word, Excel and PowerPoint that hands invoices in, one or a whole pile. **Nothing in it approves or
pays.** Every invoice and every message has one link to the invoice in Purser, in the person's own browser, where the passkey signs. Code:
`cloud/node-host/azure/teams*.ts`; the app's files: [integrations/teams](../../../integrations/teams/README.md). Test money and made-up invoices only.

**Nothing here was run against a real Teams, Outlook, Word, Excel, PowerPoint, Entra or Azure.** It was built from Microsoft's pages, read on 29, 30 and 31 December 2026, and tested
against a stand-in (`test/support/fakeTeams.ts`). The first run in a tenant of Purser's own decides what has to change.

## The design: how a person is known in the tab

Teams can give the tab a token of Microsoft Entra that says who is signed in to Teams
([single sign-on](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-overview)). That is a name at
Microsoft, not a person in Purser. So it is **tied once, in Purser, by the passkey**:

1. The person signs in to Purser in their own browser and presses "Tie my Teams account". Purser asks the passkey again.
2. Purser sends that browser to Microsoft to sign in (authorization code with PKCE, a state that is good once, for ten minutes and for this
   person only, and a nonce). It asks for `openid` and `profile`, nothing else, and keeps no token.
3. The ID token says which account it is. Purser keeps its directory and object id beside the person: one account, one person.

The tie starts in Purser and never in Teams. A link or a code that starts in a tab could be sent to an owner by somebody else, who would then see
the owner's payments in their own Teams. Here there is nothing to send.

| Question | Answer |
|---|---|
| Who can tie | An owner or a CFO, signed in with a passkey, after a fresh passkey check. Never a key, an agent, or a sign-in with Google or Microsoft |
| What the tab's token must show | Signed by this directory's keys (RS256), for this application, version 2.0, the scope `access_as_user`, asked for by Teams, Outlook or Microsoft 365 itself (the seven client ids of step 3), not expired, and issued in the last two hours |
| What it may read | Two answers. The list: supplier, amount, due date, what the checks said and the state, for payments that are open or were paid in the last seven days. And one invoice of the company at a time, when the person presses it: what Purser read of it (number, dates, amounts, the last four of the account), what the checks said and why it is held. It is what the same person reads on that invoice's page in Purser, and less: no PDF, note, VAT number, whole account number or name of a person ([below](#one-invoice-in-the-tab)) |
| What it may do | In the tab nothing: there are two routes for it, both a GET. Out of Outlook, Word, Excel and PowerPoint it also hands in a file ([below](#the-pane-beside-a-mail-and-in-word-excel-and-powerpoint)). The rest of Purser takes no Microsoft token |
| For how long | A token: two hours at most. The tie: 90 days, then the passkey again. Tying the same account again before the end goes on as it was: the messages stay on, with the same hours, and those that were sent are kept up to date. With another account all of that is forgotten in the same step |
| How it is taken back | "Untie" in Purser, by the person or by any owner, without a passkey. It also ends when the person is removed, deactivated or no longer owner or CFO, and when the company closes. Each read looks at this first, so it works at once |
| Who hears of it | Every owner, when an account is tied and when it is untied. When it ends by its 90 days: the owners and the CFO. All three are in the security log |

**What a stolen token could show.** Whoever takes the token out of a tab can read that same list, and the same sheet of each invoice, for as long as the token lives, two hours at most:
who the company pays, how much and when, the last four of the account, and why something was stopped. They cannot open the document, see a whole account number, sign, pay or change anything. Each reading stands in the company's security log. With one out of Outlook they can also hand in a file as that person's
upload. It goes through every check, and above the company's limit nothing is paid without the passkey.
They cannot make it last longer: that takes the person's sign-in at Microsoft. Untie, and the token shows nothing from the next request on. Whoever holds the
person's whole Microsoft account, or their unlocked laptop with Teams open, sees the list until the tie is ended.

## One invoice in the tab

On a wide window the list stands at the left and the chosen invoice beside it; on a phone first the list and then one invoice, and Teams' own back button goes back to the list
([page](https://learn.microsoft.com/en-us/javascript/api/@microsoft/teams-js/pages.backstack), 25 September 2026). The look is Purser Cloud's own (`officeLook.ts`). Code: `teamsPaper.ts` (what is read), `teamsReason.ts` (how it is told).

| On the screen | Where it comes from |
|---|---|
| The paper | What Purser read of the invoice, marked. Not the document: drawing a PDF takes a script and a frame of its own, which the tab's policy does not let in, and it stays that way. The document is one press away, in Purser. A sheet a model read says so |
| The checks | The engine's own row of them (`ap.checks`, [engine-events.md](../../../docs/engine-events.md)) and the findings that stand now. A check that did not run is not on the list, and one that passed when the invoice came in is left out where a finding stands on the same thing now |
| A changed account | The known one beside the one on this invoice: the last four characters and the country of each. A name that only looks like a supplier's: both names |
| A sum that is wrong | What it adds up to beside what the invoice asks, in whole cents |
| A possible copy | The other invoice's number, amount, date and whether it was paid. Only one of the same company |
| What waits for you | On ink, the amount in empty rings under a pen: nobody signed it. The rings are the same for every payment |
| A signed or paid one | The note the signature left, with its seal, drawn from the hash of exactly the terms that were signed (`src/policy/signedNote.ts`, what the payment's page in Purser shows). Purser asks the engine for it only where the payment is signed or paid; one that Purser paid alone within the limit has none, and one that is held never has |
| Hidden orders | The sentence that was found, as quoted text: without markup, link or whole account number, 180 characters at most |

Who asks for an invoice of another company, for one that is not there, or with something that is no number of an invoice gets the same answer: there is no such invoice.

## The tab in Outlook and Microsoft 365

A personal tab with a manifest of version 1.13 or later opens there too, out of the package that is in Teams
([page](https://learn.microsoft.com/en-us/microsoftteams/platform/m365-apps/extend-m365-teams-personal-tab), 3 November 2026). Two things had to be let in, each exactly as that page names it:

- **Who may ask for the token**: the client ids of step 3. Purser refuses every other one here, that of Word and Excel in a browser too: it opens the pane, and not this list.
- **Who may show the page in a frame**: `*.cloud.microsoft`; Teams: `teams.microsoft.com`, `*.teams.microsoft.com`; Microsoft 365: `*.microsoft365.com`, `*.office.com`; Outlook: `outlook.office.com`,
  `outlook.office365.com` and Microsoft's own two for trying things, `outlook-sdf.office.com` and `outlook-sdf.office365.com`.

It is the same page with the same answers: what is refused in Teams is refused there. The messages stay in Teams.

## The pane beside a mail, and in Word, Excel and PowerPoint

One button, **To Purser** ("Naar Purser"), in four programs. In Outlook it stands beside a mail, in Word, Excel and PowerPoint on the ribbon. Code: `teamsOutlook.ts` (what it may do), `officeAnswer.ts` (what it is told),
`teamsPane.ts` and `officePaneJs.ts` (the page).

- **One paper.** In Word, Excel and PowerPoint the document that is open becomes a PDF and goes in. In Outlook the invoice of the open mail does.
- **A pile.** Drop as many files as you like on the pane, or whole mails, or choose them. They go in one after the other: the pile gets smaller, and each lands under ready, waits for you, stopped or no invoice.
- **The answer.** What Purser does while it does it, from the engine's own events and nothing else; then the verdict, the amount, the supplier, the checks, and what does not fit side by side: the account Purser knows and
  this one by their last four, the two sums, or the sentence that wanted to steer an AI, as quoted text.

| Question | Answer |
|---|---|
| What it asks of the program | Outlook: `MailboxItem.Read.User`, "read item", the mail that is open and no other ([levels](https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/understanding-outlook-add-in-permissions), 25 February 2026). The others: `Document.ReadWrite.User`, the document that is open. Microsoft asks for write there also from a pane that only reads ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/requesting-permissions-for-api-use-in-content-and-task-pane-add-ins)). Nothing of Microsoft Graph |
| Who is it | The tie the tab has. Without one the pane says how to tie, and sends nothing |
| Who may send | Who may hand in an invoice in Purser itself: an owner. A CFO signs and does not hand in, and is told so. An AP clerk hands in there, but cannot tie an account |
| Which token | One that Outlook, Word, Excel or PowerPoint asked for. A token out of Teams or Microsoft 365 opens the list and not this |
| What it goes through | The upload of the console, whole: the agreement, or the list of made-up companies on Azure (`PURSER_AZURE_MADE_UP_COMPANIES`); the month's number and the room; 15 MB; the malware scan; every check. The same refusal, with the same code |
| What is not the same | An owner's tick that Purser may read uploads in the portal (`own-read`) does not count here: it asks for a person who signed in with a passkey, and this one signed in at Microsoft. And [who looked at the sender](#who-looked-at-the-sender) |
| How many | 20 files a minute and 300 a day for one person, 40 and 600 for one company, three at once. The pane waits as long as Purser says and goes on by itself |
| The same file twice | The invoice that is there, never a second one: a file is known by its contents, whatever its name, its mail or the way it came. That also holds when the month's number is used |
| When the line breaks, or the pane is closed | A paper leaves the pile only on an answer. No answer: the same paper again, twice; then the pile stops and names what still has to go. The names stay on the device for a day, so a pane that is opened again says them too. The files themselves are not kept |
| What it can never do | Approve, sign, pay, propose, end a hold, or change a setting. The person it hands in for holds two rights there, to read and to hand in |

**A document that is made into a PDF twice is two files.** Word, Excel and PowerPoint write another file each time. Sent again, the check on its number stops the second as a copy of the first; nothing is paid twice.

**Words from a mail or a file are data.** A file's name is shown as text. It is stored without hidden characters and with the ending of what the file is by its first bytes. Pictures in the text of a
mail, mails in a mail and links to a file elsewhere are not offered, and are refused when they are sent all the same.

### Who looked at the sender

An invoice that comes in through the mailbox is held when its sender did not pass ([m365.md](m365.md)). Whoever presses once on sixty mails did not look at sixty senders either. So:

| What was handed in | What it does |
|---|---|
| The document that is open in Word, Excel or PowerPoint; one file chosen there | An upload like any other. The person has it in front of them |
| The invoice of the open mail, and that mail's own headers say that its sender passed SPF, DKIM and DMARC for the address it names | The same |
| The open mail's headers say that it did not pass | Held for its sender: `sender_unverified`, as in the mailbox |
| The open mail's headers say nothing | Held until a person looked: `came_unseen` |
| More than one at once; anything dropped on Outlook's pane or taken out of a mail that was dropped; more than six in a minute | Held until a person looked: `came_unseen`. And for its sender too, where the headers say so |

The headers come from the person's own computer. So what they say can add a hold and lift none: a pass only means that nothing is added. The server decides, and what is left out counts as "nobody looked". A held invoice goes on when an
owner says in Purser, with the passkey, that they looked. Sent in once more by itself it stays held. The headers are read for this and not kept; of them the verdict in words stays with an invoice that is held for its sender.

### In Excel

Two things more, both of them reading ([officeExcel.ts](../../../cloud/node-host/azure/officeExcel.ts), and `officeExcelJs.ts` for what happens in the sheet):

- **"Statement of account?"** lays the sheet that is open beside the books, with the comparison Purser has for a supplier's statement ([statement.md](../../../docs/statement.md)). The pane sends the cells as they are shown, 1,000 rows of 40 columns at most; code reads them, no
  model; nothing of the sheet is filed or kept. The sheet has to call itself a statement and name the supplier as Purser knows it. The answer stands in the pane. **"Mark it in my sheet"** writes one column right of the list, with a word and a colour for each line, only where that column is empty.
  "Take it away again" clears those cells, and only those that still hold what was put there. After the pane is closed the column is the person's to delete.
- **"What is open?"** sets the open invoices as a table of Excel's own at the cell the person is in, only where all cells are empty: supplier, amount, currency, due date, state, what to know and a link to the invoice in Purser. The same payments and words as the tab, no account number. Pressed again it brings
  that table up to date where it stands. It is a picture of that moment: Excel asks Purser nothing by itself.

A supplier's words are set as text, in cells that were made text first, with Excel's own sign for text before them, so a supplier called `=HYPERLINK(...)` stays a name. Amounts are numbers, days are days.

### In Word and PowerPoint

- **"A letter to a supplier"** (Word) lists what is held and a supplier can answer: another account, a sum that is wrong, a copy. The letter is read first and set at the cursor on a press. Code writes it. It names no account and says that the supplier is called on a number the company already had.
  There is none for an invoice with orders to an AI, or of a supplier that only looks like one on file: nobody knows who would read it. Purser sends nothing.
- **"This month on a slide"** (PowerPoint) shows the month so far and adds one slide at the end on a press: what was paid, what was stopped, turned down and is still held, from the same reading as the monthly report in Purser. No supplier or person is on it. The slide is made for a wide page (16:9); a newer PowerPoint tells its own size.

Code: `officeMore.ts` and `officeMoreJs.ts`.

### What works where

From Microsoft's pages, read on 31 December 2026:

| | Browser | Windows | Mac | iPad, phone |
|---|---|---|---|---|
| The app installs in Word, Excel, PowerPoint ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/unified-manifest-overview#client-and-platform-support), 23 December 2026) | yes | Microsoft 365, version 2501 (18407.20002) or later | 16.103 (25101427) or later | no |
| The app installs in Outlook (same page) | yes | the new one, and the classic one from version 2307 (16626.20132), with Microsoft 365 | no | no |
| The open document as a PDF ([`getFileAsync`](https://learn.microsoft.com/en-us/javascript/api/office/office.document)) | **Excel only.** Word and PowerPoint give no PDF there: the pane says to save one and drop it | all three | all three | - |
| Who you are ([single sign-on](https://learn.microsoft.com/en-us/javascript/api/requirement-sets/common/identity-api-requirement-sets), 22 October 2025) | Outlook yes; the others only for a file in SharePoint or OneDrive | yes | yes | no |
| Dropping mails and attachments on the pane ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/drag-drop-items), 26 November 2025) | mails (as .eml) and attachments, no files from the desktop | the new Outlook as in a browser; the classic one: attachments and files, and a mail as .msg, which Purser does not open | - | no |

One manifest holds all four (`mail`, `document`, `workbook`, `presentation` in `extensions.requirements.scopes`), beside the tab and the bot. An older Office on Windows, one that was bought once, Outlook on a Mac and every phone need Microsoft's older
XML manifest instead; there is none here. Microsoft says that an app an administrator hands out to everybody can also install in older versions ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/concepts/duplicate-legacy-metaos-add-ins), 16 October 2026).
In Excel the PDF is "the entire document": Microsoft does not say what happens to a sheet that is hidden or has a print area. Microsoft names no largest size for the PDF or for what is dropped; Purser's is 15 MB each.

**Picking mails in the list, up to a hundred, and pressing once** works too, and is off. Microsoft gives a pane the mails that are picked only with `Mailbox.ReadWrite.User` ([page](https://learn.microsoft.com/en-us/javascript/api/outlook/office.mailbox)): to read, change and send every
mail in the mailbox. With this kind of manifest it works in the classic Outlook on Windows alone ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/item-multi-select), 25 February 2026). Dropping the same mails on the pane asks for no such right, so that is what the package does.
Whoever wants the other all the same makes it with `bash owner.sh package teams mails` (`--many-mails`), and an administrator agrees to that right. The pane is the same page, and asks for the picked mails' attachments and headers only.

**How the person is known.** The program gives the pane a token for the same registration as the tab's ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/register-sso-add-in-aad-v2), 24 July 2026). Microsoft calls this way
"legacy" since it has a newer one, nested app authentication, in all four programs ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/enable-nested-app-authentication-in-your-add-in), 9 December 2026). That one needs a large library of Microsoft's in the pane and a second kind of
sign-in on the registration, and then this application asks for its own token, so its id says nothing any more about where the person is. When Microsoft ends the older one, the pane says that the program did not say who you are, and the rest goes on.

**Microsoft's script in the pane is not held by a hash.** `office.js` comes from Microsoft's address only and is renewed there ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/referencing-the-javascript-api-for-office-library-from-its-cdn), 2 December 2026), and it fetches
its part for each program from beside itself. The pane's policy lets scripts in from that one address, and lets nothing on the page ask anybody but Purser; Microsoft's telemetry is refused by it. Word, Excel and PowerPoint in a browser stand at other addresses than Outlook, so
their page is another one (`/v1/teams/office`) with the very same policy but for who may show it: `*.cloud.microsoft`, `*.officeapps.live.com`, `*.sharepoint.com`, `*.office.com` and `*.microsoft365.com`. Microsoft publishes no list for add-ins there; a frame of another site at one of these shows a page without Office around it, which does nothing.

## A passkey inside Teams

Purser does not ask for a passkey in the tab, and the tab's own policy forbids it (`publickey-credentials-get=()`). What was found on 29 December 2026:

| Where | What the documentation says |
|---|---|
| Desktop and web | The tab is an iframe on another site. A passkey there needs the page around it to allow `publickey-credentials-get` ([web.dev](https://web.dev/articles/webauthn-within-iframe)). Microsoft lists what a tab can ask for (camera, microphone, location, notifications, MIDI, opening a link) and a passkey is not on it ([device permissions](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/device-capabilities/native-device-permissions)) |
| iPhone and iPad | The tab is a web view inside the Teams app. WebKit allows passkeys there only for an entitled browser or a site the app is tied to ([WebKit 250912](https://bugs.webkit.org/show_bug.cgi?id=250912)). Purser's site is not tied to Microsoft's app |
| Android | A web view does passkeys only when the app switches them on, for sites tied to that app or for a browser ([Android](https://developer.android.com/identity/sign-in/credential-manager-webview), 23 December 2026). Nothing says that Teams does |
| Microsoft's own advice | Use the system's browser for passkeys ([Entra](https://learn.microsoft.com/en-us/entra/identity-platform/support-fido2-authentication)) |

No page of Microsoft says that a passkey works in a tab. So it is not relied on.

## Which way of posting can follow a payment

| Way | Can it change its own message later? | What it needs | Used |
|---|---|---|---|
| **A bot of the app** | Yes: `PUT /v3/conversations/{id}/activities/{id}` ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages), 22 December 2026) | An Azure Bot (free for Teams) and the app installed by the person. **No Microsoft Graph right at all**: it writes only to people who have the app | **Yes** |
| Graph, a chat message | Not for a program: application rights can only change `policyViolation`; otherwise it takes a signed-in person's `Chat.ReadWrite`, which is every chat they have ([page](https://learn.microsoft.com/en-us/graph/api/chatmessage-update), 3 April 2026) | Far too much | No |
| Graph, a notice in the activity feed | A new one can take the place of the last (`chainId`), it is a line of text and not a card | `TeamsActivity.Send.User`, which each person allows ([page](https://learn.microsoft.com/en-us/graph/api/userteamwork-sendactivitynotification)) | No |
| A webhook of Workflows | No. The company's address takes a message and gives back no id to change it with. A workflow of the company's own could; the standard template does not | Nothing at Microsoft. The old connector webhooks stopped in May 2026 ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook)) | Only for the notice that was there already (`cloud/src/alerts.ts`): one message when a payment waits, never changed |

## What the messages hold to

- **One for each payment.** It waits, is signed, on its way, paid, stopped with why, or sent without an answer ("May have been paid": look at the bank first, do not pay it again; never called stopped): the same message is changed where it stands. When it needs the person
  anew (stopped after it was signed, say) a new one is sent, because Microsoft's pages do not say that a changed message makes a sound, and the old one
  is taken away.
- **"Paid" is not said while a payout is under way.** Then it says "sent, waiting for the bank". When the bank confirmed it, it says so; where the record holds no payout
  for an invoice that is marked paid, it says that this is only what Purser's record says.
- **The amount first, then what it is.** Then who and when, why, and what to do. A hold is shown: the known account beside this one by their last four, or what the sum is beside what is asked. Of a
  sentence hidden in a document only that it is there: words of somebody else's are not brought into a chat, where they would stay. Schema 1.5; Teams takes up to 1.6, on a phone too, and three columns at most
  ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-reference), 22 December 2026). A picture of the invoice is not in it: Teams takes a picture from a public address only. Teams gives the
  colours itself, by day and by night; Purser asks for none of Teams' purple.
- **A message only tells.** One link, to the invoice in Purser. No button, reply, word or code does anything. What somebody types to the bot picks one of three
  questions, and nothing else ([below](#asking-in-teams)).
- **A phone's locked screen shows that something waits**, not to whom or how much. In the chat itself the supplier and the amount stand.
- **Quiet hours** (19:00 to 07:30 unless the person chooses others): nothing is sent or changed; after them each message says how it stands then.
- **A short summary at 08:00**, Monday to Friday, when something waits: how many, how much together, what is past its date, what may have been paid already, what is stopped.
- **Off with one switch** in Purser, without a passkey. Switching on takes one. Each person has their own; it is off until they switch it on.
- **It does not fall silent by itself.** Seven days before a tie ends, whoever has the messages on gets one that says from which day they stop and where to tie again (not in the
  quiet hours). When the 90 days are over the owners and the CFO are told, by e-mail where the server sends e-mail, and in the security log.
- **At most 12 new messages an hour for one person**, so a heap of false invoices does not ring all day. The rest follow, and the tab has them all.
- **Words from an invoice are words.** Links, markup and hidden characters are taken out, and what is left stands in a piece of text in which Teams reads no markup.

## Asking in Teams

Built on 1 January 2027, and not yet run in a real Teams. `due`, `stopped`, and `why` with an invoice's number, in the chat with Purser; in a chat or meeting chat with others `/due`, `/stopped`, `/why NK-88120`, and then
**only the asker sees the answer** ([targeted messages](https://learn.microsoft.com/en-us/microsoftteams/platform/agents-in-teams/targeted-messages), 12 December 2026; Teams takes it away after 24 hours). Where Teams does not take it for one person
it goes to the chat between the two, and never to everybody. An answer is a figure, a line, the time and where it comes from, with one link. `due` is the same sum as `=PURSER.DUE()` in Excel. No model reads the question.

**"Pay", "approve", "ok" get one fixed sentence**: nothing in Teams can approve or pay. There is no route behind it; `test/teams-ask.test.ts` types seventeen of them and looks that nothing was called and nothing changed.

Teams brings a question to `POST /v1/teams/bot` ([teamsDoor.ts](../../../cloud/node-host/azure/teamsDoor.ts)). Refused there, each with a test, is everything that is not all of this:

| Microsoft's page asks ([1 September 2026](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication)) | Purser asks besides |
|---|---|
| a token in the `Authorization` header, a valid JWT, issued by `https://api.botframework.com`, for this bot, within its time, signed (RS256) by a key of Microsoft's list | 100 kB at most, and each message once: what was taken is remembered for three days, longer than a token may be good |
| the token's service address is the message's | and that address is Teams' own, or Purser's token for Teams would go wherever a message says |
| the key is endorsed for Teams | our directory, our bot, zod, twenty questions a minute for one person |

Who asks is known by the tie (owner or CFO). Somebody else hears how to tie an account and nothing of any company. A platform freeze stops the door too: then the bot is silent.

## Payment day in a chat

Built on 1 January 2027, and not yet run in a real Teams. One card in the group chat of whoever does the payments, posted on the company's payment day at its hour ([payday.md](../../../docs/payday.md)) and then changed where it stands: so many
are ready and how much, so many wait for a passkey, signed, so many of so many paid, and what stays behind. Everybody there sees the same card, so it has **counts and totals, and no supplier, number or account**. One link, into Purser.

- **Which chat** comes from Teams itself: an owner whose account is tied puts Purser in it. Only that owner then gets a message, and nothing is shown.
- **The yes** is that owner's in Purser, under Connections, with the passkey, within a day. Every owner is told. One chat for a company.
- **The end**: an owner or the CFO presses "Stop showing it" (no passkey; the last card goes too), Purser is taken out of the chat, or that owner's tie ends or goes to another account. The last card goes too, where Teams lets it.
- A card is never posted twice. Where nobody knows whether Teams took it, or Purser could not note which one it is, that day has none. An invoice that comes in after the card is for the next one. A changed card makes no sound.
- **Whoever is in the chat reads it**, also who comes in later, and it stays there under the rules of that Microsoft 365.

## Ask for the key, beside a meeting

Built on 1 January 2027, and not yet run in a real Teams. What it is and what it does not stop: [ask-for-the-key.md](../../../docs/ask-for-the-key.md). Here is only how it stands in Teams ([teamsCall.ts](../../../cloud/node-host/azure/teamsCall.ts)):

- **A panel beside the meeting**, and the same page as a tab in the app and in a chat. Whoever asks is known by the token Teams gives the page.
- **The meeting's stage**: "Show it to everybody" puts the digits there, and the page changes by itself. A presenter or organiser may ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/apps-in-teams-meetings/build-apps-for-teams-meeting-stage), 13 July 2026). Where Teams does not do it, the page opens in the browser, to share by hand.
- **Answering is never in Teams.** A frame there may not ask for a passkey. The message from Purser's bot opens the person's own browser; it comes only to somebody who has the messages on, also in their quiet hours.
- **A tie "to ask only"** for who is no owner and no CFO, made in Purser under Connections with their passkey. **It shows the names and roles of the colleagues who can be asked**, and nothing else: no amount (none is asked there, and none is read), no list, no invoice, no message, no question of the bot's. Every owner is told so when it is made. When that person becomes an owner or the CFO it still opens nothing more.
- **One right**: `MeetingStage.Write.Chat`, to put a page of its own on the stage. It reads no chat, hears nothing and sees nobody.
- On a desktop; in a browser only in Microsoft's developer preview. In a call with another organisation there is no panel ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/apps-in-teams-meetings/build-tabs-for-meeting), 13 October 2026): use Purser itself.

**To see it**: a package with a higher `--version`, uploaded; a meeting of your own with a second account; in the meeting **Apps**, **Purser**, **Add**; the panel opens. Not known until it ran: whether an app with this tab, a bot and the pane installs in a meeting; whether the page opens as a panel and not only as a tab; how the stage looks.

## Figures in Excel that stay true

Built on 1 January 2027, and not yet run in a real Excel. Purser's own functions, in any cell ([officeCellsJs.ts](../../../cloud/node-host/azure/officeCellsJs.ts)):

| In a cell | What it is | Where it comes from |
|---|---|---|
| `=PURSER.DUE("EUR")`, `=PURSER.DUE("EUR",TODAY()+7)` | still to pay: waiting for a signature, ready, or signed and not paid yet; all of it or up to a day | the tab's own list |
| `=PURSER.STOPPED("EUR")` | what was stopped, together | the same |
| `=PURSER.PAID("2026-12")`, `"2026Q4"`, `2026` | what was paid, by the day it was paid, by your own bank too; not what you closed as paid another way | the reading of the monthly report; above 5,000 invoices the same from the database |
| `=PURSER.VAT("2026Q4")`, and `"owed"` or `"balance"` | VAT on what was bought, by default. An overview, no return | the books |
| `=PURSER.INVOICE("AP-0012","due")` | one thing of one invoice | the tab's list |
| `=PURSER.OPEN()` | all that is open, as a list | the same |
| `=PURSER.ASOF()` | when Purser last answered | Purser's answer |

- **A number that adds up.** A click on it opens a card: how many, the largest three, what is **not** in it, and where it comes from.
- **Never an old figure as if it were new.** The whole workbook asks once a minute. Without an answer for two and a half minutes every cell shows `#N/A` with the reason. The block that the pane sets ends in a line of Excel's own arithmetic, which says "Old" an hour after the last answer, also for a colleague who has no Purser.
- **What may have been paid is never "to pay".** A bill your own bank paid is paid. One whose line on the statement asks for a look is in no sum, and the card names it. What was paid is read once a minute for a company, so that figure can be two minutes old.
- **No sum that leaves something out.** More than can be read at once, an amount that does not read, two currencies without saying which: a word, and no figure.
- The figures travel with the file, and the pane says so. No account number is in any of them.
- Microsoft's limits: not on an iPad, not in Office 2021 or older; who opens the file needs the app too; the first load can take minutes.

## Try the four in one sitting

For the owner, in a tenant of your own, after steps 1 to 8 below. Made-up invoices. Was the app there already: make the package with a higher `--version` and upload it once; run `new version`, so that the Azure Bot gets its address.

1. **Purser**, **Connections**, **Purser in Teams**: switch the messages on. **Invoices**: put in one that is right and one whose amounts do not add up. *See in Teams:* the stopped one, in red, the two sums side by side.
2. In Teams, open the chat with **Purser** and type `due`. *See:* one sum, what it is made of, the time.
3. Type `why` and the number of the stopped one. *See:* the same two sums. Type `approve`. *See:* "Nothing in Teams can approve or pay."
4. Make a group chat with a second account. The plus sign at the top, **Add apps**, **Purser**, **Add**. *See:* a message that only you can read.
5. In that chat type `/`, pick **due**. *See:* "Only you can see this message". Look with the second account: nothing is there.
6. **Purser**, **Connections**: **Show it there**, and your passkey.
7. **Purser**, **Payment day**: today's weekday, an hour that has passed. *See in the group chat, within a minute:* the card.
8. File what is ready, and sign it with your passkey. *See:* the same card changes, to "wait for a passkey", to "signed", to "paid".
9. In Excel in a browser, a new workbook: **Home**, **Purser**, **Figures that stay true**. *See:* seven lines; click the first figure, and its card opens. It may take two minutes the first time.
10. In Purser, turn one invoice down. *See in Excel, within a minute:* the sum changes. Then type `=PURSER.VAT("2026Q4")` in a cell of your own.

**Write down what did not go so**, with the program and its version. Most likely to need a repair: whether Excel gives a function the person's sign-in when the pane was never opened; whether the pane's strict policy lets Excel's function loader run; whether
a function may give a number and a card in one (if the cells stay empty, `localStorage.setItem('purser.plain','1')` in the pane's console makes them bare numbers); how the slash menu shows the three; whether the install event names who did it.

## When Azure refuses the bot in West Europe

A bot can be kept in West Europe or outside the regions (`global`); in Europe there is no other. A subscription that may use a few regions only, such as a sponsored one, can get `RequestDisallowedByAzure`
for it, and the deployment then says that `teams` was left out. Write `teams@global` in `AZURE_PARTS` in place of `teams`; no value has to be given again. (`"where": "global"` among the values of `teams` is the same.)
**What that changes:** Microsoft no longer promises that what the bot itself keeps stays in the EU. The messages go through it: supplier, amount and why a payment waits. For a sandbox with made-up companies that
is no loss; for a real company, use a subscription that takes West Europe.

## What it does not protect, and does not do

- **It is for made-up companies.** The data processing agreement a company signs does not name Teams or the Microsoft 365 folder yet. Before a real company gets them, that text needs a new version, and each company signs it anew.
- **What was sent stays in Teams.** Suppliers and amounts stand in the person's chat, under the rules of their Microsoft 365 (retention, search by an
  administrator). Untying stops new ones; Purser does not take the old ones back, and they are not kept up to date after that.
- **Whoever administers the Microsoft 365 of the company can become its owner's account there**, and then sees the list. They cannot sign.
- **Purser believes Microsoft about who is signed in to Teams.** Whoever takes that account over sees the list, and only that.
- **Microsoft's script runs in the tab.** Teams shows no tab without it. It is held to one exact file by its hash; it could read what the tab shows, as Teams itself can.
- **The tab shows what the cloud's copy of the record says**, which follows the engine after each act. The page in Purser is the one that counts.
- **A message can come twice**, when nobody knows whether Teams took it: no answer came, or an error of Teams' own (408, or 500 and up). It is then sent again after two minutes and
  after an hour, so three times at most. Each time the payment needs the person anew (it became theirs to sign, say) has three tries of its own. Only the last one is kept up to date;
  each says from when it is. After the third the tab and the morning summary have it. The
  summary, the first message and the one before a tie ends are missed rather than sent twice. "Busy" (412, 429) says that it was not taken, and counts for no try.
- **A message is up to a minute late**, and everybody is looked at one after the other. With many people it takes longer.
- **What Outlook says of a mail's sender is Outlook's word on that person's computer.** Whoever controls the computer can make it say "passed", as they can save a PDF and upload it in Purser. It lifts no hold, and every check on the
  invoice itself is the same.
- **It comes beside the notice in a channel**, where a company has that on (Connections, Alerts): both are sent, and only this one changes.
- **Someone else's payments are not hidden.** An owner beside a CFO sees what waits for the CFO, as in Purser itself.
- **Only this directory.** A person of another directory needs the app and the registration there. An Azure Bot for all directories cannot be made any more
  ([since 31 July 2025](https://learn.microsoft.com/en-us/azure/bot-service/bot-service-quickstart-registration)).
- **One Teams account, one company.** Whoever owns two companies in Purser ties the account to one of them.
- **No "Send to Purser" on a message in Teams.** Such a command gives only the place of the file in the sender's OneDrive or SharePoint
  ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/create-task-module)); to fetch it Purser would have to be able to read files of others through Microsoft Graph. This app has no right there at all, and keeps none.
- Its rows are not in the company's export. They go with the tie, and within a minute after the company closes or the person leaves; while the part is switched off they stay.

**Not known until it ran in a real tenant**: whether the back button of Teams on a phone reaches the tab; whether each phone opens the link in its own browser or in one inside Teams; how the card looks there;
whether the first call to Teams answers with its regional address; whether Entra takes `botid-` in the address with a token of version 2.0. Of Outlook, Word, Excel and PowerPoint: which client id the new Outlook on Windows
asks with (Microsoft's list has one for "desktop" and one for "web"; the server's log names the id of a refused one, `teams_token_refused`); whether the sign-in in a browser needs a second script of Microsoft's that the pane's policy refuses; whether one
package with a tab, a bot and four programs installs in each; what a browser's Outlook gives for a mail that is dropped; at which addresses Word, Excel and PowerPoint show the pane in a browser; whether a link opens the person's own browser from each. In June 2026 somebody reported that the new Outlook also asks the address without a path
([question](https://learn.microsoft.com/en-us/answers/questions/5922820/outlook-add-in-manifest-specifies-sub-path-url-but), no answer from Microsoft's pages); Purser refuses a frame there, and keeps doing so.

## What it costs (looked up on 29 December 2026)

- Azure Bot: the free tier F0. Teams is a standard channel, with unlimited messages at no charge ([prices](https://azure.microsoft.com/en-us/pricing/details/bot-services/)).
- The tab and single sign-on: nothing. No other service, and no Microsoft Graph call at all.
- The tab in Outlook and Microsoft 365, and the pane in all four programs: nothing.
- Each person needs Teams with a work account: for the test tenant that is the Microsoft 365 Business Basic of [m365.md](m365.md).
- Limits: 7 messages a second and 1,800 an hour in one chat, 50 calls a second for the app in one directory ([limits](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit), 11 December 2026).

## Putting it in a tenant of your own

Once, by Purser's owner. In a tenant of Purser's own, never a school's, an employer's or a customer's. Made-up names and test money only.
It takes an administrator of that tenant for steps 1 to 4 and 7. When it is the directory the Azure subscription is in, `bash owner.sh register teams` in the portal's Cloud Shell does steps 1 to 4, without a secret, and
`bash owner.sh values` prints what step 5 has to be told ([azure.md](../../../docs/azure.md#switching-a-part-on)). Tried on a stand-in only (`test/azure-owner-values.test.ts`).

**1. The registration.** At [entra.microsoft.com](https://entra.microsoft.com), top right: check that it is the right directory. **App registrations**, **New registration**. Name:
`Purser for Teams`. Accounts: **Single tenant only**. Register. Write down **Application (client) ID** and **Directory (tenant) ID**. Do not use the
registration of Microsoft 365 (m365.md) again: this one has no right at all to mail or files, and stays that way.

**2. Where the browser comes back.** **Authentication**, **Add Redirect URI**, **Web**: `https://<server>/v1/teams/callback`. Nothing else.

**3. What Teams may ask for.** **Expose an API**:
- **Application ID URI**, **Add**: `api://<server>/botid-<client ID>`, in small letters. Step 6 prints it for you to copy.
- **Add a scope**: name `access_as_user`, **Admins and users**, any clear words, **Enabled**.
- **Add a client application**, once for each program the person uses, each with that scope ticked. The first two are Teams; without the others the app works in Teams alone. No others: Purser refuses a token that any other program asked for.
  From Microsoft's list ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad), 3 November 2026):

  | Client id | Whose | For |
  |---|---|---|
  | `1fec8e78-bce4-4aaf-ab1b-5451cc387264` | Teams on desktop and phone | the tab |
  | `5e3ce6c0-2b1f-4285-8d4b-75ee78787346` | Teams in a browser | the tab |
  | `4765445b-32c6-49b0-83e6-1d93765276ca` | Microsoft 365 in a browser | the tab |
  | `0ec893e0-5785-4de6-99da-4ed124e5296c` | Microsoft 365 on a desktop | the tab |
  | `d3590ed6-52b3-4102-aeff-aad2292ab01c` | Outlook, Word, Excel and PowerPoint on a desktop, and Microsoft 365 on a phone (one id) | the tab and the pane |
  | `bc59ab01-8403-45c6-8796-ac3ef710b3e3` | Outlook in a browser | the tab and the pane |
  | `27922004-5251-4030-b22d-91ecd9a37ea4` | Outlook on a phone | the tab |
  | `93d53678-613d-4013-afc1-62e9e444a0a5` | Word, Excel and PowerPoint in a browser | the pane |

  Not `ea5a67f6-b6f3-4338-b240-c655ddc3cc8e`, which Microsoft's page of add-ins offers in their place: it lets every Office program in, also one that is not on this list.
- **Manifest**: `requestedAccessTokenVersion` is `2`. Save.
- **API permissions**: remove `User.Read`. The list is empty.

**4. How the server proves it is this application.** The same two ways as in [m365.md](m365.md), step 5: a federated credential for the server's managed identity when the
registration is in the subscription's own directory, else a client secret in the vault as `teams-client-secret` (its value, not its id), and its last day in the calendar.

**5. The bot and the settings.** Add `teams` to `AZURE_PARTS`, with `directory`, `clientId` and `proof` in `AZURE_PARTS_VALUES`, and run `new version` ([azure.md](../../../docs/azure.md#the-parts)). [teams.bicep](teams.bicep) makes the Azure Bot with the Teams channel and the address where Teams brings questions (`https://<server>/v1/teams/bot`), and gives the settings out:
`PURSER_AZURE_TEAMS_TENANT`, `PURSER_AZURE_TEAMS_CLIENT_ID`, `PURSER_AZURE_TEAMS_CLIENT_SECRET` or `PURSER_AZURE_TEAMS_IDENTITY`, and `PURSER_AZURE_TEAMS_NOTICES=bot`.
The subscription needs the provider `Microsoft.BotService`, and applying it accepts Microsoft's terms for the Teams channel. Some settings and not all: the server does not start, and names what is missing. Without the last one there is the
tab alone.

**6. The package.** `bash owner.sh package teams` in the portal's Cloud Shell. Or on a clone of this repository:

```sh
npx tsx scripts/teams-package.ts --host <server> --client-id <client ID>
```

It writes `purser-teams.zip` after checking it against Microsoft's schema of the present manifest (1.31, November 2026), and prints the address for step 3.
The first one has the pane in all four programs. By hand add `--office` for that; `--outlook` is the pane in Outlook alone, and with neither there is the tab and no pane. For the tab alone add `--no-messages`; the address then has no `botid-`.
An app that is there already gets the pane by a higher `--version`; an administrator agrees to the new rights once. Was the registration made before 31 December 2026: run `bash owner.sh register teams` again, it adds Word, Excel and PowerPoint in a browser. A later version: `--version 1.0.1`, and the same file name.

**7. Into Teams.** For everybody in the tenant: [admin.teams.microsoft.com](https://admin.teams.microsoft.com), **Teams apps**, **Manage apps**, **Upload new app**, the zip. Then **Setup policies** to pin it for the
owner. For yourself alone, where uploading is allowed: in Teams **Apps**, **Manage your apps**, **Upload an app**, **Upload a custom app** ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/apps-upload), desktop or browser, not on a phone).

**8. Tie yourself.** The card under Connections says in one sentence how it stands, shows the messages and the tab with their last sign of life, and keeps the settings of each one press away. Where Teams cannot reach
you, it says what to do and has one button to try again. Open Purser in your browser, sign in with your passkey, **Connections**, **Purser in Teams**, **Tie my Teams account**. Then open Purser in Teams: the tab shows what waits, and beside it the first invoice. Back in Purser, **Switch messages on**;
the first message comes at once, or Purser says why not.

**In the other programs.** It is the same app: whoever has it in Teams gets it in the rest, after a few minutes, or a day when an administrator hands it out. Close the program and open it again. Sign in there with your work account.

- **Outlook.** Open a mail with a made-up invoice. In a browser and in the new Outlook: **Apps** above the mail, then **Purser**. In the classic one: **To Purser** on the ribbon. The pin at the top of the pane keeps it open beside the next mail. To throw a pile in, pick the mails in the list and drag them onto the pane.
- **Word, Excel, PowerPoint.** Open a document. On the tab **Home**, at the right: **To Purser**. Not there? **Home**, **Add-ins**, and choose Purser under the ones of your organisation. In a browser the file has to be in SharePoint or OneDrive.
- **Microsoft 365** (the app itself): Purser is under **Apps** on the left.

The pane says it when this account is not tied yet (step 8).

**9. Look at it once on each**: desktop, a browser, an iPhone, an Android phone. Press an invoice, press its button and see that it opens your own browser, that you sign there with your passkey,
and that the message in Teams then says signed, and paid. The same in Outlook (a browser, the new one, the classic one) and in Microsoft 365; send one invoice from a mail, and send it again: it says that it was there. Then a document from Word, one from Excel and one from PowerPoint, and a pile of five mails dropped on the pane. Write down what did not go so; that decides what changes here.

## How to switch it off

- One person: **Untie** in Purser, or an owner does it for them. In Teams the app can be removed as well; Purser then says that Teams cannot reach the person.
- Only the messages: **Switch messages off**. Tying the same account again does not switch them on or off.
- Only the pane: upload the package made without `--office`, with a higher version, and take the client ids of Outlook off the registration when the tab should not open there either.
- Everybody: take `teams` out of `AZURE_PARTS` and run `new version`. Its routes and its card are gone, and nothing is asked of Microsoft. To end it at Microsoft too, delete the Azure Bot and
  the registration, and remove the app in the Teams admin centre.
