# Microsoft Teams, Outlook and Microsoft 365: what waits for me, and an invoice in from a mail

One app of Purser's own for the owner or CFO of a small company: a tab with what waits and what is held, and each invoice as paper with what was checked,
in Teams, in Outlook and in the Microsoft 365 app; one message in Teams per payment that is kept up to date; and a pane beside a mail in Outlook that sends its invoice to Purser. **Nothing in it approves or
pays.** Every invoice and every message has one link to the invoice in Purser, in the person's own browser, where the passkey signs. Code:
`cloud/node-host/azure/teams*.ts`; the app's files: [integrations/teams](../../../integrations/teams/README.md). Test money and made-up invoices only.

**Nothing here was run against a real Teams, Outlook, Entra or Azure.** It was built from Microsoft's pages, read on 29 and 30 December 2026, and tested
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
| What it may do | In the tab nothing: there are two routes for it, both a GET. Out of Outlook it also hands in a file ([below](#the-pane-beside-a-mail-in-outlook)). The rest of Purser takes no Microsoft token |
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

- **Who may ask for the token**: the client ids of step 3. Purser refuses every other one, those of Word and Excel in a browser too.
- **Who may show the page in a frame**: `*.cloud.microsoft`; Teams: `teams.microsoft.com`, `*.teams.microsoft.com`; Microsoft 365: `*.microsoft365.com`, `*.office.com`; Outlook: `outlook.office.com`,
  `outlook.office365.com` and Microsoft's own two for trying things, `outlook-sdf.office.com` and `outlook-sdf.office365.com`.

It is the same page with the same answers: what is refused in Teams is refused there. The messages stay in Teams.

## The pane beside a mail in Outlook

The person opens a mail and presses **Send to Purser**. The pane lists the PDFs and e-invoices (XML) of that one mail; a press sends one of them; then it says in a sentence or two what the checks say, with a link to the
invoice in Purser. Code: `teamsOutlook.ts` (what it may do) and `teamsPane.ts` (the page).

| Question | Answer |
|---|---|
| What it asks of Outlook | `MailboxItem.Read.User`, "read item": the mail that is open and no other ([levels](https://learn.microsoft.com/en-us/office/dev/add-ins/outlook/understanding-outlook-add-in-permissions), 25 February 2026). There is no narrower one that gives an attachment ([page](https://learn.microsoft.com/en-us/javascript/api/outlook/office.messageread)). Purser's page reads the list of attachments and the one file that is pressed, not the text, the subject or the sender. It asks nothing of Microsoft Graph |
| Who is it | The tie the tab has. Without one the pane says how to tie, and sends nothing |
| Who may send | Who may hand in an invoice in Purser itself: an owner. A CFO signs and does not hand in, and is told so. An AP clerk hands in there, but cannot tie an account |
| Which token | One that Outlook asked for, on a desktop or in a browser. A token out of Teams or Microsoft 365 opens the list and not this |
| What it goes through | The upload of the console, whole: the agreement, or the list of made-up companies on Azure (`PURSER_AZURE_MADE_UP_COMPANIES`); the month's number and the room; 15 MB; the malware scan; every check. The same refusal, with the same code |
| What is not the same | An owner's tick that Purser may read uploads in the portal (`own-read`) does not count here: it asks for a person who signed in with a passkey, and this one signed in at Microsoft |
| The same file twice | The invoice that is there, never a second one: a file is known by its contents, whatever its name, its mail or the way it came. That also holds when the month's number is used |
| What it can never do | Approve, sign, pay, propose, or change a setting. The person it hands in for holds two rights there, to read and to hand in |

**Words from the mail are data.** A file's name is shown as text. It is stored without hidden characters and with the ending of what the file is by its first bytes, so a name makes no mail and no other kind of file of it. Pictures in the text of a
mail, mails in a mail and links to a file elsewhere are not offered, and are refused when they are sent all the same.

**How the person is known.** Outlook gives the pane a token for the same registration as the tab's ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/register-sso-add-in-aad-v2), 24 July 2026). Microsoft calls this way
"legacy" since it has a newer one, nested app authentication ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/enable-nested-app-authentication-in-your-add-in), 9 December 2026). That one needs a large library of Microsoft's in the pane and a second kind of
sign-in on the registration, and then this application asks for its own token, so its id says nothing any more about where the person is. The older one is listed for both Outlooks on Windows
([page](https://learn.microsoft.com/en-us/javascript/api/requirement-sets/common/identity-api-requirement-sets), 22 October 2025), and Microsoft's page of the registration names Outlook in a browser for it. When Microsoft ends it, the pane says that Outlook did not say who you are, and the rest goes on.

**Where it runs**: Outlook in a browser, the new Outlook on Windows, and the classic one with a Microsoft 365 subscription. Not on a Mac or a phone, and not for a mailbox on a server of one's own: an app with this kind of manifest does not
install there ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/unified-manifest-overview#client-and-platform-support), 23 December 2026). The tab does open on a phone.

**Microsoft's script in the pane is not held by a hash.** `office.js` comes from Microsoft's address only and is renewed there ([page](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/referencing-the-javascript-api-for-office-library-from-its-cdn), 2 December 2026), and it fetches
its part for each Outlook from beside itself. The pane's policy lets scripts in from that one address, and lets nothing on the page ask anybody but Purser; Microsoft's telemetry is refused by it.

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

- **One for each payment.** It waits, is signed, on its way, paid, or stopped with why: the same message is changed where it stands. When it needs the person
  anew (stopped after it was signed, say) a new one is sent, because Microsoft's pages do not say that a changed message makes a sound, and the old one
  is taken away.
- **"Paid" is not said while a payout is under way.** Then it says "sent, waiting for the bank". When the bank confirmed it, it says so; where the record holds no payout
  for an invoice that is marked paid, it says that this is only what Purser's record says.
- **The amount first, then what it is.** Then who and when, why, and what to do. A hold is shown: the known account beside this one by their last four, or what the sum is beside what is asked. Of a
  sentence hidden in a document only that it is there: words of somebody else's are not brought into a chat, where they would stay. Schema 1.5; Teams takes up to 1.6, on a phone too, and three columns at most
  ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-reference), 22 December 2026). A picture of the invoice is not in it: Teams takes a picture from a public address only. Teams gives the
  colours itself, by day and by night; Purser asks for none of Teams' purple.
- **A message only tells.** One link, to the invoice in Purser. No button, reply, word or code does anything, and the bot reads nothing: the app is marked
  as one that only writes, and the Azure Bot has no address to be written to.
- **A phone's locked screen shows that something waits**, not to whom or how much. In the chat itself the supplier and the amount stand.
- **Quiet hours** (19:00 to 07:30 unless the person chooses others): nothing is sent or changed; after them each message says how it stands then.
- **A short summary at 08:00**, Monday to Friday, when something waits: how many, how much together, what is past its date, what is stopped.
- **Off with one switch** in Purser, without a passkey. Switching on takes one. Each person has their own; it is off until they switch it on.
- **It does not fall silent by itself.** Seven days before a tie ends, whoever has the messages on gets one that says from which day they stop and where to tie again (not in the
  quiet hours). When the 90 days are over the owners and the CFO are told, by e-mail where the server sends e-mail, and in the security log.
- **At most 12 new messages an hour for one person**, so a heap of false invoices does not ring all day. The rest follow, and the tab has them all.
- **Words from an invoice are words.** Links, markup and hidden characters are taken out, and what is left stands in a piece of text in which Teams reads no markup.

## What it does not protect, and does not do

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
- **An invoice sent in from Outlook is an upload of that person's.** Nothing of its mail comes along: not who sent it, nor whether that was checked. An invoice that comes in through the mailbox is held for its sender ([m365.md](m365.md)); this one is not, as with a PDF
  a person saves and uploads. The checks on the invoice itself are the same.
- **It comes beside the notice in a channel**, where a company has that on (Connections, Alerts): both are sent, and only this one changes.
- **Someone else's payments are not hidden.** An owner beside a CFO sees what waits for the CFO, as in Purser itself.
- **Only this directory.** A person of another directory needs the app and the registration there. An Azure Bot for all directories cannot be made any more
  ([since 31 July 2025](https://learn.microsoft.com/en-us/azure/bot-service/bot-service-quickstart-registration)).
- **One Teams account, one company.** Whoever owns two companies in Purser ties the account to one of them.
- **No "Send to Purser" on a message in Teams.** Such a command needs an address the bot can be written to, which it does not have now, and it gives only the place of the file in the sender's OneDrive or SharePoint
  ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/messaging-extensions/how-to/action-commands/create-task-module)); to fetch it Purser would have to be able to read files of others through Microsoft Graph. This app has no right there at all, and keeps none.
- Its rows are not in the company's export. They go with the tie, and within a minute after the company closes or the person leaves; while the part is switched off they stay.

**Not known until it ran in a real tenant**: whether the back button of Teams on a phone reaches the tab; whether each phone opens the link in its own browser or in one inside Teams; how the card looks there;
whether the first call to Teams answers with its regional address; whether Entra takes `botid-` in the address with a token of version 2.0. Of Outlook: which client id the new Outlook on Windows
asks with (Microsoft's list has one for "desktop" and one for "web"; the server's log names the id of a refused one, `teams_token_refused`); whether the sign-in in a browser needs a second script of Microsoft's that the pane's policy refuses; whether one
package with a bot and the pane installs in both; whether a link opens the person's own browser from each. In June 2026 somebody reported that the new Outlook also asks the address without a path
([question](https://learn.microsoft.com/en-us/answers/questions/5922820/outlook-add-in-manifest-specifies-sub-path-url-but), no answer from Microsoft's pages); Purser refuses a frame there, and keeps doing so.

## What it costs (looked up on 29 December 2026)

- Azure Bot: the free tier F0. Teams is a standard channel, with unlimited messages at no charge ([prices](https://azure.microsoft.com/en-us/pricing/details/bot-services/)).
- The tab and single sign-on: nothing. No other service, and no Microsoft Graph call at all.
- The tab in Outlook and Microsoft 365, and the pane: nothing.
- Each person needs Teams with a work account: for the test tenant that is the Microsoft 365 Business Basic of [m365.md](m365.md).
- Limits: 7 messages a second and 1,800 an hour in one chat, 50 calls a second for the app in one directory ([limits](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/rate-limit), 11 December 2026).

## Putting it in a tenant of your own

Once, by Purser's owner. In a tenant of Purser's own, never a school's, an employer's or a customer's. Made-up names and test money only.
It takes an administrator of that tenant for steps 1 to 4 and 7. When it is the directory the Azure subscription is in, `bash owner.sh register teams` in the portal's Cloud Shell does steps 1 to 4, without a secret, and
`bash owner.sh values` prints what step 5 has to be told ([azure.md](../../../docs/azure.md#switching-a-part-on)). Tried on a stand-in only (`test/azure-owner.test.ts`).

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
  | `d3590ed6-52b3-4102-aeff-aad2292ab01c` | Outlook on a desktop, and Microsoft 365 on a phone (one id) | the tab and the pane |
  | `bc59ab01-8403-45c6-8796-ac3ef710b3e3` | Outlook in a browser | the tab and the pane |
  | `27922004-5251-4030-b22d-91ecd9a37ea4` | Outlook on a phone | the tab |

  Not `ea5a67f6-b6f3-4338-b240-c655ddc3cc8e`, which Microsoft's page of add-ins offers in their place: it lets every Office program in, Word and Excel too.
- **Manifest**: `requestedAccessTokenVersion` is `2`. Save.
- **API permissions**: remove `User.Read`. The list is empty.

**4. How the server proves it is this application.** The same two ways as in [m365.md](m365.md), step 5: a federated credential for the server's managed identity when the
registration is in the subscription's own directory, else a client secret in the vault as `teams-client-secret` (its value, not its id), and its last day in the calendar.

**5. The bot and the settings.** Add `teams` to `AZURE_PARTS`, with `directory`, `clientId` and `proof` in `AZURE_PARTS_VALUES`, and run `new version` ([azure.md](../../../docs/azure.md#the-parts)). [teams.bicep](teams.bicep) makes the Azure Bot with the Teams channel, and gives the settings out:
`PURSER_AZURE_TEAMS_TENANT`, `PURSER_AZURE_TEAMS_CLIENT_ID`, `PURSER_AZURE_TEAMS_CLIENT_SECRET` or `PURSER_AZURE_TEAMS_IDENTITY`, and `PURSER_AZURE_TEAMS_NOTICES=bot`.
The subscription needs the provider `Microsoft.BotService`, and applying it accepts Microsoft's terms for the Teams channel. Some settings and not all: the server does not start, and names what is missing. Without the last one there is the
tab alone.

**6. The package.** `bash owner.sh package teams` in the portal's Cloud Shell. Or on a clone of this repository:

```sh
npx tsx scripts/teams-package.ts --host <server> --client-id <client ID>
```

It writes `purser-teams.zip` after checking it against Microsoft's schema of the present manifest (1.31, November 2026), and prints the address for step 3.
For the tab alone add `--no-messages`; the address then has no `botid-`. **With the pane beside a mail add `--outlook`**; the address stays the same. An app that is there already becomes one with the pane by a higher `--version`;
an administrator agrees to the new right once. A later version: `--version 1.0.1`, and the same file name.

**7. Into Teams.** For everybody in the tenant: [admin.teams.microsoft.com](https://admin.teams.microsoft.com), **Teams apps**, **Manage apps**, **Upload new app**, the zip. Then **Setup policies** to pin it for the
owner. For yourself alone, where uploading is allowed: in Teams **Apps**, **Manage your apps**, **Upload an app**, **Upload a custom app** ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/apps-upload), desktop or browser, not on a phone).

**8. Tie yourself.** The card under Connections says in one sentence how it stands, shows the messages and the tab with their last sign of life, and keeps the settings of each one press away. Where Teams cannot reach
you, it says what to do and has one button to try again. Open Purser in your browser, sign in with your passkey, **Connections**, **Purser in Teams**, **Tie my Teams account**. Then open Purser in Teams: the tab shows what waits, and beside it the first invoice. Back in Purser, **Switch messages on**;
the first message comes at once, or Purser says why not.

**In Outlook and Microsoft 365**: after Teams took the app, look for Purser under **Apps** on the left of each; Microsoft 365 on Android has to be started again first. For the pane open a mail with a made-up invoice: in a browser and in the new Outlook under
**Apps** above the mail, in the classic one on the ribbon. An add-in that an administrator hands out can take a day to appear.

**9. Look at it once on each**: desktop, a browser, an iPhone, an Android phone. Press an invoice, press its button and see that it opens your own browser, that you sign there with your passkey,
and that the message in Teams then says signed, and paid. The same in Outlook (a browser, the new one, the classic one) and in Microsoft 365; send one invoice from a mail, and send it again: it says that it was there. Write down what did not go so; that decides what changes here.

## How to switch it off

- One person: **Untie** in Purser, or an owner does it for them. In Teams the app can be removed as well; Purser then says that Teams cannot reach the person.
- Only the messages: **Switch messages off**. Tying the same account again does not switch them on or off.
- Only the pane: upload the package made without `--outlook`, with a higher version, and take the client ids of Outlook off the registration when the tab should not open there either.
- Everybody: take `teams` out of `AZURE_PARTS` and run `new version`. Its routes and its card are gone, and nothing is asked of Microsoft. To end it at Microsoft too, delete the Azure Bot and
  the registration, and remove the app in the Teams admin centre.
