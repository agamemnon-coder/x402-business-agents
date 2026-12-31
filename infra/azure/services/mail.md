# Invoices by mail on Azure

For the second, separate sandbox of Purser Cloud on Azure. **Test money and made-up invoices only.** It is built and tested against
stand-ins, and on in the sandbox on Azure since 30 December 2026 ([run 12](https://github.com/agamemnon-coder/x402-business-agents/actions/runs/52838275336)): its containers, queues and scanner were made, and the server started with them. **No mail has gone through it yet.**

A mail put in a container of Blob Storage is scanned by Microsoft Defender for Storage. Only when Defender found no threat in that very
version does Purser take it, keep it encrypted, and file its PDF invoices for the company it was for. Service Bus keeps what is still to be done.

```text
file in the drop -> Defender scans it -> queue mail-scans -> the Worker's email() -> queue mail-inbox -> the Worker's queue() -> the company's engine
```

## Where mail comes from here

From nowhere by itself: **no address on the internet leads to this sandbox.** Somebody with the right puts a message, as an `.eml` file, in
the container `mail-drop` under the name `<company>/<name>.eml`: `<company>` is the company's short name in Purser, `<name>` is letters,
digits, `-` and `_`. That name is all that says whose mail it is. By hand, from an address named in `dropFrom` and as an identity in `droppers`:

```sh
az storage blob upload --auth-mode login --account-name <account> -c mail-drop -n northwind/test-1.eml -f test-1.eml
```

Set `AZURE_MAIL_DOMAIN` to a name that cannot receive anything, such as `mail.invalid`: the app shows `<company>@<domain>` as the company's
address. A real address needs what is not built here:

1. A domain, or a part of one, that is this sandbox's own, with an MX record. Never one of Purser's live domains; those are refused.
2. A server that receives the mail, checks SPF, DKIM and DMARC, refuses unknown companies while the sender is still there to be told, and puts
   the message in the drop. A Microsoft 365 mailbox read by a program of its own is one way.
3. A way for Purser to know that server's results from lines the sender wrote. Until then every mail from the drop counts as from an
   unproven sender, and its invoice waits for a person.

## What it does for a customer

- A supplier's invoice comes in without anyone typing it over, and the sender's side never waits for the engine.
- A file Defender finds infected never reaches Purser or the person who would open it.
- A mail is filed once, also when a message comes twice or the server stops halfway. If the engine is away it is tried again, later each time.

## What is held to, and by what

| | In the code (`cloud/node-host/azure/`) | At Azure (`mail.bicep`) |
|---|---|---|
| Only a clean mail is read | Defender's own message **and** the tag on the blob say "No threats found" | The server's identity can read a blob only where the tag says so, and can write no tag |
| Only the version that was scanned | Read with `If-Match` on the ETag Defender names, and held to its SHA-256 when it gives one | |
| Not for ever, not lost | Nine attempts, as at Cloudflare, then the queue `mail-dead`. Once an hour a clean mail that was given up while the store or the database was away is tried again | After ten hand-outs Service Bus puts it there itself; kept 14 days |
| Nobody else | A token of the managed identity, no key | No shared keys. The drop answers the server's subnet, Defender, and what you name. A dropper can write there, and read and delete nothing |

A mail that is infected, not scanned, changed or refused stays in the drop, unread, for a person. The server's log says it as an error, with the
company and the start of the file name's SHA-256 (`printf northwind/test-1.eml | sha256sum`), and counts once an hour what has lain there
longer than an hour (`mail_drop_waits`). With `monitor` on, an e-mail says so too (`needs-a-look`). After 14 days Azure deletes it. To try one of these again, put it there again under a new name.

A clean mail that was not refused is tried again without you: once an hour, for as long as it lies there. Only when Defender's own message called that very version clean,
which the server wrote down when the message came, and the tag still says so. A file with a clean tag for which no message ever came is only counted.

That does not help for a mail Purser took and gave up later, when the engine stayed away or refused it: Purser knows a mail by its bytes, so the
same file is the same mail and is not filed. The log says `mail_drop_refused_before`, the file stays, and the company's list of mail to look at has it as refused.
Upload the invoice in Purser, or send it as a new message.

| In the log | |
|---|---|
| `mail_drop_infected`, `mail_drop_not_scanned` | Defender's verdict, with its code. Not read |
| `mail_drop_changed`, `mail_drop_verdicts_differ` | Another version than the one scanned; or the message and the tag disagree. Not read |
| `mail_drop_no_company`, `mail_drop_too_large`, `mail_drop_refused` | The name is no company's; over 25 MB; or the Worker refused it, with its reason |
| `mail_drop_taken`, `mail_drop_had_already` | Purser has it now; or had this very mail, waiting or done. The file is gone from the drop |
| `mail_drop_refused_before` | Purser had this very mail and marked it refused. Not filed again |
| `mail_drop_waits`, `mail_drop_not_listed` | How many files lie there, a line for each verdict. `no_verdict`: Defender said nothing. `not_taken`: clean, and refused or never handed on. Or the drop could not be counted this hour |
| `mail_drop_not_handed_on` | The hourly try of a clean mail failed. It is tried again an hour later |
| `azure_mail_not_followed` | A mail was filed, and the copy of the record that Teams and Copilot read could not follow at once, or the platform was frozen in that moment. The next act in the company brings it along |
| `azure_message_dead`, `azure_queue_failed` | A message was given up (look in `mail-dead`); a queue does not answer |

## What it costs

Azure's price list for swedencentral in euros, before tax, read on 29 December 2026 (prices.azure.com/api/retail/prices); 730 hours a month.

| | A month |
|---|---|
| Service Bus Standard, 0.0123 an hour, with 13 million operations. Two queues that are waited on use about 0.2 million | 8.98 |
| Defender for Storage on this one account, 0.0122 an hour | 8.91 |
| Scanning, 0.1367 a GB. With the cap at 10 GB, and the 20 GB Microsoft may go over it | 0 to 4.10 |
| Event Grid (the first 100,000 operations are free), storage, lists | a few cents |
| **Together** | **about 18 to 22** |

## What it does not protect

- **What Defender misses.** "No threats found" is not "safe". A PDF with a password may not be seen as such. Purser's own checks come after it.
- **Who sent it, and to whom.** Whoever may write to the drop can put any mail there, for any company.
- **Someone who manages the resource group.** They can change roles, tags and settings.
- **The queues' and the topic's address.** They are on the internet and take only Azure's sign-in. A private address needs Service Bus Premium
  (0.8454 an hour, about 617 a month), and Defender does not deliver to a topic without a public one.
- **The cap.** Over it nothing is scanned, so no mail is taken until the next month. The log says so.
- **A sender who waits for an answer.** A mail that is refused bounces to nobody.
- **Defender in every directory.** Microsoft does not support malware scanning in a directory that is set to its EU Data Boundary, and its scanner may
  share a file's hash with Defender for Endpoint. The scan itself runs in the region of the account.
- **The files' first minutes.** Until it is taken a mail lies in the drop encrypted by Azure's own keys only.

## Switching it on

1. **One right more for the deployment, by the subscription's owner, before the first run with `mail`.** Microsoft wants
   [two rights on the whole subscription](https://learn.microsoft.com/azure/defender-for-cloud/defender-for-storage-configure-malware-scan) from whoever switches the scan on, and `purser-github` has rights on the resource
   group alone. So it gets a role that holds those two and nothing else. `bash owner.sh ready` does it ([azure.md](../../../docs/azure.md#switching-a-part-on)), or by hand in the Cloud Shell of the portal (the button `>_` at the top; choose Bash):

   ```sh
   SUB=$(az account show --query id -o tsv)
   APP=$(az ad sp list --display-name purser-github --query "[?displayName=='purser-github'].id" -o tsv)
   az role definition create --role-definition '{ "Name": "Purser mail scanner", "IsCustom": true, "Description": "Reads and makes the scanner of Defender for Storage. Nothing else.", "Actions": ["Microsoft.Security/datascanners/read", "Microsoft.Security/datascanners/write"], "AssignableScopes": ["/subscriptions/'"$SUB"'"] }'
   az role assignment create --role "Purser mail scanner" --scope "/subscriptions/$SUB" --assignee-object-id "$APP" --assignee-principal-type ServicePrincipal
   ```

   If the last command does not know the role yet, wait a minute and give it again. **Do not take Security Admin or another ready-made role for it:** that one also reads every resource group of the subscription, and a deployment
   that reaches more than its own group stops at the sign-in, `stop the server` too. Leave the role for as long as `mail` is on: each `new version` puts the scan's settings there again and may need it again. To take it away:

   ```sh
   SUB=$(az account show --query id -o tsv)
   APP=$(az ad sp list --display-name purser-github --query "[?displayName=='purser-github'].id" -o tsv)
   az role assignment delete --role "Purser mail scanner" --scope "/subscriptions/$SUB" --assignee "$APP"
   az role definition delete --name "Purser mail scanner"
   ```

   **Not tried yet**, as nothing here was: whether these two are enough shows in the first run. If they are not, it stops at the parts, with Azure's code, and leaves the server that runs alone.
2. Add `mail` to `AZURE_PARTS` and run `new version` ([azure.md](../../../docs/azure.md#the-parts)). Who may put mail there goes in
   `AZURE_PARTS_VALUES` (`droppers`, `dropFrom`). Defender makes its scanner's identity and gives it the right to send its results (EventGrid Data Sender) itself: in run 13, on 30 December 2026, Azure refused
   the same right a second time (`RoleAssignmentExists`), so the template gives none. **That a result arrives is not seen yet:** step 4 shows it. `scannerPrincipal` in an older block of values is taken and not used.
3. The company the mail is for is on the list `companies` in `AZURE_PARTS_VALUES`. Any other one's mail is refused: here Microsoft keeps the data, and no agreement with a real company says so.
   The server gets its four settings from the deployment; with some of the four missing, or one misspelled, it does not start.
4. Put a made-up mail there, then the EICAR test file as `<company>/eicar.eml`, and look for `mail_drop_taken` and `mail_drop_infected`.

## Switching it off

Take `mail` (and `events`, which needs it) out of `AZURE_PARTS` and run `new version`: the server asks nothing of these services any more. Mail it had taken but not yet filed stays "queued" in
Purser. To stop the cost, set `isEnabled` of `defenderForStorageSettings` to false, then delete the namespace `purser-mail-...`, the topic
`purser-mail-scans-...` and the account `pursermail...`. What lies in the drop is gone then. The role of step 1 is on the subscription and not in the group: take it away with the commands there.

## Sources

learn.microsoft.com, read on 29 December 2026: Service Bus REST API (peek-lock, renew, unlock, delete, send), duplicate detection, dead-letter queues, service
endpoints; Defender for Storage malware scanning (introduction, on-upload, results, response and Event Grid); Get and Set Blob Tags, conditional headers;
conditions for role assignments on blobs; built-in roles. The tag's name in the condition: Microsoft's Defender for Cloud lab, module 19.
