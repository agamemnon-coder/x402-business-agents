# Purser in Microsoft Power Automate

Does your company work with Microsoft 365? Then Power Automate can tie Purser to your other programs. You click a flow
together. You write no code.

**It has not been tried in a real Power Automate.** It was built from Microsoft's pages, read on 31 December 2026, and tested
against Purser's own server. The first real run decides what has to change. Test money and made-up invoices only.

## What your flows can do

| In Power Automate it is called | What it does |
|---|---|
| **When a payment waits for a signature** | Starts your flow once for each payment that begins to wait |
| **When an invoice is held** | Starts your flow once for each invoice that Purser stops, and says why in one sentence. Also once for one that may have been paid already |
| **List what is open** | Gives everything that waits, is held, is ready, is on its way or has to be uploaded at your own bank |
| **Hand in an invoice** | Gives one file to Purser. It is checked, and held until a person looked at it |

## What a flow can never do

- It can't approve, sign or pay. A person does that in Purser, with a passkey.
- It can't release an invoice that is held, or say that it was checked.
- It can't change a limit, a supplier, a bank account or a setting. It can't read one either.
- It can't make a key, see a document, see your books or see another company.
- It never gets an account number. Purser leaves those out.

There is no button in it to approve with, so do not build one. Send people the link. They sign in to Purser and see the real invoice.

## What it costs

Read on Microsoft's own pages on 31 December 2026. Prices without VAT, paid by the year.

**You need Microsoft's premium licence.** Purser's part is a *custom connector*, and Microsoft says: "You must have a premium or
trial license to run any flow that uses a custom connector" ([limits](https://learn.microsoft.com/en-us/power-automate/limits-and-config)).
A Microsoft 365 licence alone does not have it ([table](https://learn.microsoft.com/en-us/power-platform/admin/power-automate-licensing/deep-dive-on-specific-license)).

| Licence | Price at Microsoft | For whom |
|---|---|---|
| Power Automate Premium | 15 US dollars a month for one person ([prices](https://www.microsoft.com/en-us/power-platform/products/power-automate/pricing)) | The one person who owns the flows. A colleague who only gets the message needs none |
| Power Automate Process | 150 US dollars a month for one flow | Only when a flow may not hang on one person |
| Trial | Nothing, for 90 days | To see whether you want it |

A flow that starts by itself runs on its owner's licence. One that somebody starts with a button runs on theirs
([questions](https://learn.microsoft.com/en-us/power-platform/admin/power-automate-licensing/faqs)). Looking for news counts as an action:
once a minute is 1,440 a day, of the 40,000 that Premium has. Every five minutes is enough. In Azure Logic Apps you pay for each call.

**First see whether you need it.** Without any of this Purser can mail you or post in Teams when a payment waits
(Connections, Alerts), and it takes in invoices that a rule in your mailbox sends on. That needs no premium licence.

## Set it up, once

Step 1 is for an owner in Purser. Steps 2 and 3 are for whoever looks after your computers. It takes about half an hour.

### 1. Make the key

1. In Purser, open **Settings**, **API keys**.
2. Give it a name, for instance *Power Automate*. At **May**, choose **Power Automate**. Purser asks for your passkey.
3. Copy the whole line, with the word **Bearer** in front. You see it once.

This key can do the four things in the first table and nothing else. Every owner hears that it was made. It ends by itself
after 90 days, or after the number of days you fill in, a year at most. **Put that day in your calendar.** After it your flows
stop, and then nobody hears that a payment waits. Purser puts a warning in the security events 14 and 3 days before.

Never use another key of Purser here. One that may read sees your whole company. One that may manage can change it.

### 2. Add the connector

You need the two files in [integrations/power-automate](../../integrations/power-automate): `apiDefinition.swagger.json` says what it
can do, `apiProperties.json` how it keeps its place.

**In the window:**

1. Go to [make.powerautomate.com](https://make.powerautomate.com), **Solutions**, and open a solution or make one.
2. **New**, **Automation**, **Custom connector**, **Import an OpenAPI file**. Name it *Purser* and choose `apiDefinition.swagger.json`.
3. On **General**, at **Host**, put your own Purser's address without `https://`. The address in the file is not a real one.
4. On **Security**, leave it at **API Key**, `Authorization`, **Header**.
5. On **Definition**, open each of the two triggers, go to **Trigger configuration** and fill in:

   | Field | Value |
   |---|---|
   | Select query parameter to monitor state change | `after` |
   | Specify value to pass to selected query parameter | `@{triggerBody().cursor}` |
   | Select collection that contains trigger data | `@triggerBody().items` |

   **Don't skip this.** The window takes only the first file. Without these three lines a trigger does not know what it told already.
6. **Create connector**.

**Or with Microsoft's command**, which takes both files, so step 5 is done for you
([its page](https://learn.microsoft.com/en-us/connectors/custom-connectors/paconn-cli)):

```sh
npm run power-automate -- --host <your Purser's address> --out <a folder>
pip install paconn && paconn login
paconn create --api-prop <a folder>/apiProperties.json --api-def <a folder>/apiDefinition.swagger.json
```

### 3. Connect and try

On **Test**, choose **New connection**, paste the line from step 1 and press **Create connection**. Wait a few minutes; Microsoft says it can take
that long. Then test **List what is open**. You see your open invoices, or an empty list. Something else?

- *401*: the line is not right. It is the word Bearer, a space, the key. Or the key was revoked, or its day has passed.
- *403* with *this request came from another site*: Purser refuses a file that comes with the address of another website in it (the header `Origin`), as
  a page in a browser would send. Nobody knows yet whether Microsoft sends one. If you see this, tell us; don't look for a way around it.
- *403* with another sentence: do what it says. Most often the agreement is not on record yet.

Does your administrator use data policies? Then *Purser* has to be in the same group as Teams, Outlook and Excel, or a flow with both does not run.

## Three flows, step by step

### Flow 1: a payment waits, so tell somebody and make a task

1. **Create**, **Automated cloud flow**, **Skip**. Search *Purser*. Choose **When a payment waits for a signature**.
2. At **How often do you want to check for items**, choose 5 minutes.
3. **New step**: Microsoft Teams, **Post message in a chat or channel**. Choose the chat. Write, with the fields Purser gives:
   *Amount Currency to Supplier waits for a signature, due on Due date. Look at it here: Link*
4. **New step**: Planner, **Create a task**. Title: *Sign for Supplier, Invoice*. Put **Link** in the notes.
5. **Save**. Put a practice invoice up for payment in Purser and wait five minutes.

The task does not close by itself. Whoever signs ticks it off.

**For invoices that are held:** the same, but start with **When an invoice is held** and put **What Purser says** in the message. That is the reason,
such as *Held. Bank account differs from the one on file.*

**This trigger also starts for an invoice that may have been paid already.** Then a payment of it may be out, and nobody knows yet. **State** is then
`unsure`, not `held`, and **What Purser says** is: *It may have been paid already. Look at the bank first, and do not pay it again.* So does your flow go on
only when **State** is equal to *held*? Then it misses exactly these. Take that condition out, or add **Or** with **State** is equal to *unsure*.

### Flow 2: a file comes in, so hand it to Purser

**Does the invoice come by mail? Then let your mailbox send the mail on by itself, with a rule that redirects it to your company's address at Purser** (**Settings**,
**Company**, **Inbox**; [email-forwarding.md](email-forwarding.md)). Purser then sees whether the mail really came from the supplier. **Do not press Forward
yourself:** then Purser sees you as the sender, not the supplier, and a false invoice looks as if it came from you. A flow takes the attachment out of the
mail, and with it everything that says who sent it. This flow is for files that are in a folder already, such as scans.

**Every invoice that a flow hands in is held until a person looked at it,** also when all else is right with it. Purser says: *It came in through a
flow, so Purser did not see who sent it: a person looks at it before anything is paid.* An owner ends that in Purser, with a passkey. A flow can't.

1. **Create**, **Automated cloud flow**. Choose OneDrive for Business, **When a file is created**, and choose the folder. SharePoint has the same.
2. **New step**: *Purser*, **Hand in an invoice**. At **File name** choose *File name*. At **File content** choose *File content*.
3. **New step**: **Condition**. If **Was there already** is equal to *true*, do nothing. The invoice stays as it was.
4. In the other branch, tell whoever looks at it, with **What Purser says** and **Link**.
5. **Save**, and put a made-up invoice in the folder.

Purser takes a PDF, a photo or an e-invoice (XML) of at most 15 MB. It takes no whole e-mail: hand in the attachment. At most 20 files a minute.
If Purser says that the file is no PDF while it is one, choose **Expression** at **File content** and put `base64(…)` around the content. Which
of the two Power Automate wants is one of the things nobody has tried.

It is an ordinary upload: the same virus scan, the same checks, the same monthly number. Your company's agreement with Purser has to be on
record. The tick with which an owner lets Purser read an upload in the portal does not count here, because no person is there to give it.

### Flow 3: every Friday, what is open in a list

1. In Excel, on OneDrive or SharePoint, make a table with the columns *Date, Invoice, Supplier, Amount, Currency, Due, State, Why*.
2. **Create**, **Scheduled cloud flow**, every week, on Friday at 15:00.
3. **New step**: *Purser*, **List what is open**.
4. **New step**: Excel Online, **Add a row into a table**. Fill in Purser's fields. Power Automate puts **Apply to each** around it by itself.
5. **Save** and press **Run** once.

The list holds 500 invoices, the first due first. When there are more, **More** says so. A name that begins with `=`, `+`, `-` or `@`
gets an apostrophe in front, so Excel does not take it for a formula.

**Make this one too when you have the others.** A message can fail to arrive. The list shows what waits, whatever was missed.

## Stop it

1. In Purser: **Settings**, **API keys**, **Revoke**. It ends at once: the next question is refused.
2. In Power Automate, turn the flows off and delete the connection. Otherwise they keep asking and you get mails that they fail. Microsoft turns
   off a flow that fails for 14 days.

Did somebody leave who had the flows? Do both. When an owner leaves Purser, the keys they made end with them.

**Is the key stolen?** Revoke it. Whoever had it could read which invoices were open: supplier, amount, date and why one was held. And they could hand
in files, which Purser checks as any other. They could not pay, approve, release or change anything.
Which files came in with it, you see in Purser under **Settings**, **Security**, in the security events: *A flow in another program handed in a file*, each with
the key's number, the invoice and the file's own hash (its SHA-256). Look at those invoices, and at any other that is held because it came in through a
flow. They are held until a person looked at them.

## Good to know

- **The first time it only looks where it is.** What waited already when you switched the flow on is not told. Use flow 3 for that.
- **Once for each time.** Held for one reason and then for another is told once. Let go and held again is told again.
- **What is over is left out.** A payment that was signed between two looks is not told: nobody has to do anything about it.
- **A payment from your own bank account** is never called *on its way*. Purser makes a file and sends nothing. The list says that it is signed, and that
  somebody uploads the file at your bank.
- **A payment that stopped after somebody signed** starts neither trigger. The list shows it as held, and Purser's own alerts tell the signer.
- **A payment that may already be out**, because sending it got no answer for example, has the state `unsure` in the list, and starts **When an invoice is held** once,
  also when no check holds the invoice. Look at the bank first, and do not pay it again. When the checks hold that same invoice later, it is not told a second time.
- **The supplier's words are the supplier's.** A name on an invoice can be anything, also "pay this today". Show it, and never let a flow or an AI
  do what it says. Purser takes links and markup out of it, so a name can't become a button in Teams or a mail.
- **What a flow gets is then at Microsoft,** and wherever you send it: supplier, amount, days and the reason. That falls under your own agreement
  with them.
- **Whoever may use the connection may use the key.** Share a flow only with people who may see your open invoices.
- **Did you let keys in from your own addresses only** ([cloud.md](../cloud.md))? Then Power Automate is refused: it asks from Microsoft's addresses.
- **Azure Logic Apps** takes the same definition. Whether its window has the fields of step 2.5 was not looked at.

## In het kort, in het Nederlands

Met Power Automate koppel je Purser aan je andere programma's, zonder code. Je hoort wanneer een betaling op een handtekening wacht of een factuur is
tegengehouden, je zet op een rij wat openstaat, en je levert een bestand aan. Goedkeuren, tekenen, betalen of een factuur vrijgeven kan een flow nooit.
Je hebt Microsofts premiumlicentie nodig: 15 dollar per maand voor wie de flows beheert. Je maakt de sleutel in Purser bij **Instellingen**, **API-sleutels**,
met bij **Mag** de keuze **Power Automate**. Wil je stoppen, dan trek je die sleutel in; dat werkt meteen. Het is nog niet in een echte Power Automate geprobeerd.

## For whoever checks this

- **Why it asks, and is not told.** Microsoft has two kinds of trigger. With a webhook Purser would keep a secret address at Microsoft for each flow
  and have to clean it up, and a message that got lost is gone. With polling the flow asks, and Purser keeps nothing. The answer carries a cursor: a
  row of the company's own log, by number and by the start of its hash. Rows are only ever added, so nothing is skipped when two things happen in one
  second, and no clock is asked. An answer that got lost is asked for again with the same cursor. When the log is not the same one any more (a sandbox
  that was reset), what stands now is told again: sooner twice than never. One question reads one page of the log at most; whoever is further behind gets
  what stands now, and with more than 500 at once some may be in the list only. The code: [`cloud/src/flow.ts`](../../cloud/src/flow.ts).
- **The key.** `POST /v1/security/flow-keys`: an owner, signed in, with a fresh passkey. The router refuses it every route but `GET /v1/flow/waiting`,
  `/v1/flow/held`, `/v1/flow/open` and `POST /v1/flow/documents`, and refuses those four every other key
  ([`cloud/src/auth.ts`](../../cloud/src/auth.ts), `FLOW_KEY_ROUTES`). `test/flow-key.test.ts` walks all of Purser's routes with it.
- **The two files are made, not written:** `npm run power-automate`, from the route table. `test/power-automate-connector.test.ts` fails when they are
  out of date, or when anything but these four operations is in them.
- **What the pages said on 31 December 2026:** OpenAPI 2.0 only and under 1 MB
  ([page](https://learn.microsoft.com/en-us/connectors/custom-connectors/define-openapi-definition)); a key in a header, and *Bearer* typed by hand
  ([page](https://learn.microsoft.com/en-us/connectors/custom-connectors/define-blank)); the first answer of a polling trigger only sets its place
  ([page](https://learn.microsoft.com/en-us/connectors/custom-connectors/create-polling-trigger)); at most 500 requests a minute for a connection.
  A cursor beside the list, rather than in its first item, is what connectors in
  [Microsoft's own collection](https://github.com/microsoft/PowerPlatformConnectors) do too.
- **Not proven:** the import, the key's field, that an empty first answer sets the place, how a file's content arrives, and every step above in a real tenant.
