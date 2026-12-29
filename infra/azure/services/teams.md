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
| For how long | A token: two hours at most. The tie: 90 days, then the passkey again |
| How it is taken back | "Untie" in Purser, by the person or by any owner, without a passkey. It also ends when the person is removed, deactivated or no longer owner or CFO, and when the company closes. Each read looks at this first, so it works at once |
| Who hears of it | Every owner, when an account is tied and when it is untied; both are in the security log |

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
