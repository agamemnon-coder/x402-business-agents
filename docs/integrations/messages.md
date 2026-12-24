# Messages: "a payment waits for you", where you already work

Purser tells people that a payment waits in Slack, Microsoft Teams, Google Chat, Discord, Telegram, by e-mail, through
ntfy and on their phone. It is one short message with one button, **Open Purser**. The button opens that payment's page.

**A message never approves.** It holds no code, no token and no reply word, and Purser reads no answer from any of these
products. The CFO signs the exact terms in Purser, with Face ID.

**Status: built, not tested live.** Every channel was tested against stand-ins shaped from the vendor's own
documentation (read 24 December 2026). None has been run against the real service. Test money only.

## Connect one

In Purser: Settings, Alerts (one person hears it) or Connections, Your company's channels (everyone in the channel hears it).
Only a signed-in owner can add, change or remove a place, after a fresh passkey check. Every owner is told.

| Where | Step 1 | Step 2 | Step 3 |
|---|---|---|---|
| Slack | Make an app at api.slack.com/apps and switch on Incoming Webhooks | Add a webhook for your channel and copy its URL | Paste it in Purser and save |
| Microsoft Teams | Open the channel's menu and choose Workflows | Choose the template that posts when a webhook request is received, and copy the URL | Paste it in Purser and save |
| Google Chat (Google Workspace) | Open the space's menu, Apps & integrations | Add a webhook and copy its URL | Paste it in Purser and save |
| Discord | Open the channel's settings, Integrations, Webhooks | Make a webhook and copy its URL | Paste it in Purser and save |
| Telegram | Send /newbot to @BotFather and copy your bot's token | Add the bot to your private group and look up the group's number | Enter both in Purser and save |
| E-mail | Enter the address and save | | |
| ntfy | Install the ntfy app | Subscribe to a topic with a long, random name | Paste its address in Purser and save |
| This phone | On an iPhone, open Purser in Safari and add it to the Home Screen | Open it from there and sign in | Tap Turn on and allow notifications |

Then press **Send a test**. A new place hears of payments after 24 hours, or sooner when a second owner confirms it. The
wait gives the owners time to notice a place that somebody else added. A test may go there at once: it names no company
and no payment. For Telegram the test also shows that the number is your own chat.

## What is sent

> **[TEST MONEY] A payment waits for you**
> EUR 1850.00 to Bergtex Textil GmbH
> Invoice AP-0005, due 16 November 2026
> **Open Purser**
> This message cannot approve anything. Only Face ID in Purser approves.

In Dutch: "Er wacht een betaling op jou". The words follow the company's language, and a person's own for their e-mail.

| Place | Amount and due day | Supplier and reason | Also told |
|---|---|---|---|
| A person's alert | yes | yes, made plain | |
| A company channel | yes | no | a payment was made; a payment came back or no longer counts as paid; the books of a year were closed |
| A phone | no, only how many payments wait | no | |

**Never sent:** an account number, a key, a code, a link that is not Purser's own, or anything that approves. A
supplier's name can hold a link, a mention or an instruction: Purser takes links and mentions out, and what is left stays plain words in every product.

## When it is sent

A payment that Purser's own engine files is told at once, and so is one that comes from a runner on your computer
(`cloud/src/businessEvents.ts`; until 24 December 2026 only the runner's were told).

- **Once.** Each message is written down before it is sent, so the same event again sends nothing. That is a choice:
  Purser would rather lose one message than send it twice. After a crash the next feed, the runner's next push, or a job that runs every
  five minutes, tells what was not told yet; only a message that was being sent at that very moment can be lost. The
  signed webhook loses nothing: its events wait in a queue. The payment itself keeps waiting in Purser either way.
- **No burst.** When a company's books are first filled, only a payment that began to wait in the last 15 minutes is
  told, also when that filling was interrupted and goes on later.
- **Never in the way.** A channel that does not answer holds up no payment and no booking.
- **Not from a test company.** A /try company and the guests' demo company send nothing. While Purser is
  frozen nothing new is told; it is told after. A webhook event that was already queued is still sent again: the freeze
  stops money, not notices that were on their way.

## Limits

| | |
|---|---|
| Tries | three, only after no answer, a 429 or a 5xx; Purser waits as long as the product asks, up to 10 seconds |
| Per hour | 30 alerts for each person or place, 30 messages for each channel, 30 phone notices, 10 tests for each place. The confirmations of signed payments count apart: 60 payments for a company, however many places hear them (at most ten); over that the payment is held |
| Switched off | after 20 failures in a row; every owner is told; a test that works switches it on again. The confirmation of a signed payment still tries it once, and one that arrives switches it on too |
| Redirects | never followed |

## Addresses Purser takes

Only these, over https, with the exact path. Anything else is refused, including a look-alike host.

| Product | Address | The vendor's page |
|---|---|---|
| Slack | `hooks.slack.com/services/T…/B…/…` | [Incoming webhooks](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks) |
| Microsoft Teams | `….environment.api.powerplatform.com/powerautomate/automations/direct/workflows/…/triggers/manual/paths/invoke` | [Webhooks with Workflows](https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook) |
| Google Chat | `chat.googleapis.com/v1/spaces/…/messages?key=…&token=…` | [Webhook quickstart](https://developers.google.com/workspace/chat/quickstart/webhooks) |
| Discord | `discord.com/api/webhooks/<id>/<token>` | [Webhook resource](https://docs.discord.com/developers/resources/webhook) |
| Telegram | `api.telegram.org`, built by Purser from your bot's token and the chat's number | [Bot API](https://core.telegram.org/bots/api#sendmessage) |

Microsoft's older Teams addresses (`webhook.office.com`, `logic.azure.com`) no longer work. Purser refuses them, and
shows a stored one as an old address until an owner sets a new one.

Discord gives the webhooks a person makes no buttons, so there the title and one line are the link.

The address is a credential: whoever has it can post in your channel. It is stored sealed, never shown again (only its
host), never logged and never exported. Telegram's token stands in the address Purser calls, so no log line or error
holds an address.

## Phone notices

They need the operator's keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`; `npx tsx scripts/vapid-keys.ts`
prints a pair) as secrets of the Purser Cloud Worker. Without all three they are off. On an iPhone they need iOS 16.4 or
later and Purser on the Home Screen. A phone that is gone (404 or 410 from its push service) is removed.

E-mail needs `RESEND_API_KEY` and `ALERT_EMAIL_FROM`; without them it is off.

## Not done

- Nothing has been sent to a real workspace, channel, chat, mailbox or phone.
- Purser does not look up a Telegram chat's number for you, because it reads no updates from Telegram.
- A phone has no Send a test.
