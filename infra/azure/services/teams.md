# Microsoft Teams: what waits for me, and a notice that follows the payment

A Teams app of Purser's own for the owner or CFO of a small company: a tab that shows what waits, and one message per payment that is
kept up to date. **Nothing in Teams approves, pays or changes anything.** Every row and every message has one link to the invoice in
Purser, in the person's own browser, where the passkey signs. Code: `cloud/node-host/azure/teams*.ts`; the app's files:
[integrations/teams](../../../integrations/teams/README.md). Test money and made-up invoices only.

**Nothing here was run against a real Teams, Entra or Azure.** It was built from Microsoft's pages, read on 29 December 2026, and tested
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
| What the tab's token must show | Signed by this directory's keys (RS256), for this application, version 2.0, the scope `access_as_user`, asked for by Teams itself (its two client ids), not expired, and issued in the last two hours |
| What it may read | One answer: supplier, amount, due date, what the checks said and the state, for payments that are open or were paid in the last seven days. No account number, invoice number, PDF, e-mail address or note |
| What it may do | Nothing. There is one route for it, a GET. The rest of Purser takes no Microsoft token |
| For how long | A token: two hours at most. The tie: 90 days, then the passkey again. Tying the same account again before the end goes on as it was: the messages stay on, with the same hours, and those that were sent are kept up to date. With another account all of that is forgotten in the same step |
| How it is taken back | "Untie" in Purser, by the person or by any owner, without a passkey. It also ends when the person is removed, deactivated or no longer owner or CFO, and when the company closes. Each read looks at this first, so it works at once |
| Who hears of it | Every owner, when an account is tied and when it is untied. When it ends by its 90 days: the owners and the CFO. All three are in the security log |

**What a stolen token could show.** Whoever takes the token out of a tab can read that same list for as long as the token lives, two hours at most:
who the company pays, how much and when, and why something was stopped. They cannot open an invoice, see an account number, sign, pay or change anything.
They cannot make it last longer: that takes the person's sign-in at Microsoft. Untie, and the token shows nothing from the next request on. Whoever holds the
person's whole Microsoft account, or their unlocked laptop with Teams open, sees the list until the tie is ended.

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
- **It comes beside the notice in a channel**, where a company has that on (Connections, Alerts): both are sent, and only this one changes.
- **Someone else's payments are not hidden.** An owner beside a CFO sees what waits for the CFO, as in Purser itself.
- **Only this directory.** A person of another directory needs the app and the registration there. An Azure Bot for all directories cannot be made any more
  ([since 31 July 2025](https://learn.microsoft.com/en-us/azure/bot-service/bot-service-quickstart-registration)).
- **One Teams account, one company.** Whoever owns two companies in Purser ties the account to one of them.
- Its rows are not in the company's export. They go with the tie, and within a minute after the company closes or the person leaves; while the part is switched off they stay.

**Not known until it ran in a real tenant**: whether each phone opens the link in its own browser or in one inside Teams; how the card looks there;
whether the first call to Teams answers with its regional address; whether Entra takes `botid-` in the address with a token of version 2.0.

## What it costs (looked up on 29 December 2026)

- Azure Bot: the free tier F0. Teams is a standard channel, with unlimited messages at no charge ([prices](https://azure.microsoft.com/en-us/pricing/details/bot-services/)).
- The tab and single sign-on: nothing. No other service, and no Microsoft Graph call at all.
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
- **Add a client application**, twice, each with that scope ticked: `1fec8e78-bce4-4aaf-ab1b-5451cc387264` (Teams on desktop and phone) and
  `5e3ce6c0-2b1f-4285-8d4b-75ee78787346` (Teams in a browser). No others: Purser refuses a token that any other program asked for.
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
For the tab alone add `--no-messages`; the address then has no `botid-`. A later version: `--version 1.0.1`, and the same file name.

**7. Into Teams.** For everybody in the tenant: [admin.teams.microsoft.com](https://admin.teams.microsoft.com), **Teams apps**, **Manage apps**, **Upload new app**, the zip. Then **Setup policies** to pin it for the
owner. For yourself alone, where uploading is allowed: in Teams **Apps**, **Manage your apps**, **Upload an app**, **Upload a custom app** ([page](https://learn.microsoft.com/en-us/microsoftteams/platform/concepts/deploy-and-publish/apps-upload), desktop or browser, not on a phone).

**8. Tie yourself.** Open Purser in your browser, sign in with your passkey, **Connections**, **Purser in Teams**, **Tie my Teams account**. Then open Purser in Teams: the tab shows what waits. Back in Purser, **Switch messages on**;
the first message comes at once, or Purser says why not.

**9. Look at it once on each**: desktop, a browser, an iPhone, an Android phone. Press a row and see that it opens your own browser, that you sign there with your passkey,
and that the message in Teams then says signed, and paid. Write down what did not go so; that decides what changes here.

## How to switch it off

- One person: **Untie** in Purser, or an owner does it for them. In Teams the app can be removed as well; Purser then says that Teams cannot reach the person.
- Only the messages: **Switch messages off**. Tying the same account again does not switch them on or off.
- Everybody: take `teams` out of `AZURE_PARTS` and run `new version`. Its routes and its card are gone, and nothing is asked of Microsoft. To end it at Microsoft too, delete the Azure Bot and
  the registration, and remove the app in the Teams admin centre.
