# Hearing that a mail came: the Azure Function

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** It is built and tested against
stand-ins; it has not been deployed, and neither Azure nor Microsoft 365 has answered it yet. The function's built file was also run
with Microsoft's own code for this kind of function (`@azure/functions` 3.6.0) on Node 22.24 and 26.15, without the Functions host around it.

A company that connected Outlook ([m365.md](m365.md)) has one folder whose mails come into Purser. Without this part the server asks Microsoft
for each folder every two minutes. With it, Microsoft says when something came: a small function hears it, puts one request to look on Service Bus,
and the server then looks at that mailbox itself, with the company's own sign-in.

```text
Microsoft 365 -> the function -> queue mailbox-looks -> the server looks at that mailbox
                                  every 15 minutes  -> the server looks at every mailbox, whatever it heard
```

Code: `infra/azure/functions/events/` (the function), `cloud/node-host/azure/events*.ts` (the server's side), [events.bicep](events.bicep).

## What it does for a customer

- An invoice that arrives in the folder is in Purser soon, also when many companies are connected and one look at them all takes long. How soon:
  Microsoft sends its notice within a minute on average and three at most (its own figures for mail), and the look follows 5 to 35 seconds later.
- Microsoft is asked much less often, so its limits per mailbox are further away.
- Ten mails at once are one look. A notice that never comes costs time and no invoice: at most a quarter of an hour.

With a handful of companies the gain over a look every two minutes is small. It grows with the number of mailboxes.
A notice also wakes its mailbox: for ten minutes it is then looked at every ten seconds ([m365.md](m365.md)). Everything else the Microsoft 365 part does in its round, such as filing paid invoices, then happens every 15 minutes, or at the next look at that mailbox.
So does trying a mail again that Microsoft did not give, and the rest when more than 40 mails came at once: one look takes 40.

## What is held to, and by what

| | How | Shown in |
|---|---|---|
| Microsoft's question is answered exactly | The token it sends, decoded, as `text/plain`, within the request | `test/azure-events.test.ts` |
| Nobody else puts anything on the queue | The secret word (`clientState`) in the notice, compared in constant time with its SHA-256. The function has the digest and not the word | same |
| Nothing in a notice is used | Only the subscription's id, and only when it is one of ours. No sender, no subject, no mail's id: the server looks for itself | same |
| Not too much, not too often | 256 KB, 100 mailboxes a request, 100 requests at once and then 20 a second for each instance; one instance. With `alwaysReady: 1` there can be two, so 200 and 40 | same, `events.bicep` |
| One look for many notices, and none missed | One message a mailbox and half minute, by the queue's duplicate detection, given out only when that half minute is over | same |
| A notice the queue did not take | The function says 503, and Microsoft sends it again for up to four hours | same |
| The function can do no more than this | An identity of its own that may send to this one queue and use its own storage account. No company's data, no key of Purser's, no way to the server | same, `events.bicep` |

**The subscriptions.** The server makes one for each connected folder, for three days (Microsoft allows just under seven), and renews it each day, so Microsoft can be
away for two days before one runs out. One that is gone is made anew, and the mailbox is looked at for what came in between. When Microsoft says that a sign-in
has to be renewed, that a subscription was removed or that notices were lost, the server sees to that one at once. When a company stops, its subscription is taken away, or ends
by itself within three days; a notice for it is dropped.

## What it costs

Azure's price list for swedencentral in US dollars, before tax, read on 29 December 2026 (prices.azure.com/api/retail/prices); 730 hours a month.

| | A month |
|---|---|
| The function: Flex Consumption, 512 MB, nothing kept running. The first 100,000 GB-seconds and 250,000 requests are free. Each request counts as one second at least, so that is 200,000 requests | 0.00 |
| Its storage account: a package below 1 MB and what the Functions host keeps there | a few cents (estimated, not measured) |
| The queue: in the namespace of [mail.bicep](mail.bicep), which costs 9.81 already. Waiting on one more queue is about 0.09 of the 13 million operations in that price | 0.00 |
| Its log: warnings only, in the workspace that is there | 0.00 |
| **Together** | **below 1 dollar** |

**When it reaches one dollar:** at about 276,000 requests a month, 9,000 a day. After the free part each is 0.000013. The free part is one for all functions of the subscription.
If somebody keeps its one instance busy all month: about 32, and 0.40 for each million requests. One instance that is always there (`alwaysReady: 1`): about 5.26,
and it does not count for the one instance above, so with both kept busy all month it is about 58.
Without `mail.bicep` the namespace's 9.81 is this part's own.

## What it does not protect

- **A start that takes too long.** Nothing runs when nothing comes, so a first notice waits for the function to start. Microsoft waits 3 seconds, then sends it again and waits 10. When
  more than a tenth takes longer than 3 seconds, it holds all notices back for 10 minutes; when 15 in a hundred take longer than 10, it drops them. How long this one takes is not measured.
  The look every 15 minutes finds the mail. `alwaysReady: 1` is the way out, for about 5.26 a month and with twice as much taken in a flood.
- **A flood.** The function answers only the addresses Microsoft publishes for these notices, but anybody with a Microsoft 365 of their own can have Microsoft send some here. They change
  nothing without the word, and can keep real ones from being heard. The look every 15 minutes finds the mail.
- **The word in the wrong hands.** With the word alone somebody can fill the queue with ids that are nobody's: up to 100 a request, 20 requests a second. The server takes them off one at a time,
  so real notices wait behind them, or are not taken while the queue is full, and the look every 15 minutes finds the mail. Who also knows a subscription's id can have that mailbox looked at up to four times
  a minute and its subscription renewed twice. It gives no mail, no invoice, no payment and nothing of a company. Many `events_nobodys` in the log is the sign: replace the word (below).
- **Microsoft changes its addresses.** Then every notice is refused at the door, and a new subscription with it (`events_not_subscribed` in the server's log). The list is the parameter `from`.
- **Addresses on the internet.** The storage account (which holds only the function's package), the place the package is put, and the queues take only Azure's sign-in, but from anywhere.
  A private address for the storage account needs a private endpoint, and for the queues Service Bus Premium. Neither fits below a dollar.
- **The function's own package.** The Functions host wants to own its storage account, so code that took the function over could change the package too.
- **Whether a mail that is moved into the folder gives a notice.** Microsoft's page says that one added to a folder does. If it does not, the look every 15 minutes finds it.

| In the log | |
|---|---|
| `events_on`, `events_subscribed` | The server's side runs, with the first 8 characters of the word's digest; a subscription was made |
| `events_not_subscribed`, `events_subscription_left` | Microsoft made or renewed none, with its code: asked again after 5 minutes to an hour; one could not be taken away and ends by itself |
| `events_nobodys` (once a minute at most, with how many) | Notices for a company that stopped. Many: somebody else has the word |
| `events_not_ours`, `events_too_often` (the function's, once a minute at most, with how many) | Notices without the word: not used; more requests than it answers |
| `events_too_many`, `events_not_queued` (the function's) | More than 100 mailboxes in one request; the queue did not take it, and Microsoft sends it again |
| `azure_message_dead` | A look failed nine times (queue `mail-dead`) |

## Switching it on

After `foundation.bicep`, `mail.bicep` and the Microsoft 365 part.

1. By the subscription's owner, once: `az provider register --namespace Microsoft.Web`.
2. `bash owner.sh word`, and then `bash owner.sh values` for its digest ([azure.md](../../../docs/azure.md#switching-a-part-on)). Or by hand: make the word, put it in the vault as `azure-events-state`, and keep only its digest. The vault answers the server's subnet alone, so its firewall has to let you in for this, as
   for the client secret in [m365.md](m365.md).

   ```sh
   WORD=$(openssl rand -base64 32)
   printf %s "$WORD" | openssl dgst -sha256 -r | cut -c1-64    # stateDigests
   az keyvault secret set --vault-name <vault> --name azure-events-state --file <(printf %s "$WORD") --output none; unset WORD
   ```
3. Add `events` to `AZURE_PARTS`, with the digest in `events.stateDigests` of `AZURE_PARTS_VALUES`, and run `new version` ([azure.md](../../../docs/azure.md#the-parts)). Then `bash owner.sh package events`
   in the portal's Cloud Shell. Or by hand, from a clone of this repository, onto the function app whose name begins with `purser-events-`:

   ```sh
   npx tsx infra/azure/functions/events/build.ts
   (cd out/azure-events && zip -qr ../azure-events.zip .)
   az functionapp deployment source config-zip -g purser-azure -n <functionApp> --src out/azure-events.zip
   ```
4. The server has its four settings from that same run, so until the package is there Microsoft gets no answer from the function and takes no subscription: `events_not_subscribed` in the log,
   and tried again every five minutes. Nothing is missed meanwhile, the look every 15 minutes goes on. With some of the four and not all, or one misspelled, the server does not start.
5. Look for `events_subscribed` in the log, and send a made-up invoice to the folder. From your own machine the function answers 403: that is the list of addresses.

To replace the word: put the new one in the vault under the same name and run `new version` with both digests (the server takes the newest and makes its subscriptions anew), then once more with the new digest alone.

## Switching it off

Take `events` out of `AZURE_PARTS` and run `new version`. The server looks at every mailbox each two minutes again, as before; no mail is missed. The subscriptions end by themselves within three
days. To stop the cost too, delete the function app and the plan `purser-events...`, the account `purserfunc...`, the identity `purser-events` and the queue `mailbox-looks`.

## Sources

learn.microsoft.com, read on 29 December 2026. Microsoft Graph: change notifications through webhooks, lifecycle notifications, the subscription resource (lifetime, latency), Outlook change notifications;
additional addresses for Microsoft 365, row 23. Azure Functions: Flex Consumption plan (always-ready instances do not count for the maximum) and the settings it does not take, networking options, app settings, `host.json`, the Node.js guide (without the package `@azure/functions` the older programming
model is used; Node 22, 24 and 26), identity-based connections. Service Bus: duplicate detection, scheduled messages. `Microsoft.Web/sites` in Bicep.
