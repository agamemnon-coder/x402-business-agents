# Invoices by e-mail from Gmail or Outlook

Every company in Purser Cloud has its own invoice address: `<company>@<mail domain>`, shown in Settings, Company,
Inbox (for example `northwind@in.purser.example`). `<company>+anything@<mail domain>` reaches the same inbox. Purser
files every PDF and every e-invoice (an XML file in UBL, or KSeF's own format) attached to a message sent there (at most 20
per message; an e-mail inside an e-mail is not opened) and checks each as it does an upload. With a PDF and an e-invoice of
the same bill in one message there is one invoice, read from the PDF. The same bill means the same number, currency, total,
supplier and account: when one of them differs, both are filed and the checks compare them. Nothing that arrives by e-mail is paid without the
CFO's passkey: over the payment itself, or over the rule by which the small ones of a known supplier are paid by themselves
(off until the CFO signs it; [what it refuses](../security/payment-controls.md#5-paid-by-itself-by-a-rule-the-cfo-signed)).
A bill that a colleague forwards from an address of the company is never one of those: then the supplier is not who mailed it.

The address works once the platform has set up the mail domain ([owner-setup.md](owner-setup.md), "E-mail inbox").
Until then Settings says "not routed" and "Your connections" says "not available yet".

## The short way: Outlook.com to a paid invoice

With an ordinary Outlook.com address, no licence and nobody's permission. In Purser Cloud, **Settings**, **Company**, the card
**Connect your mailbox** shows your address, these steps, and turns by itself when the first mail is in.

1. Purser: **Settings**, **Company**, **Connect your mailbox**, **Copy**.
2. outlook.com in the browser: the gear, **Mail**, **Rules**, **Add new rule**. Name: Purser.
3. Condition: **Subject includes** `invoice`. **Add another condition**: **Has attachment**.
4. Action: **Redirect to**, the copied address. Not **Forward to**: then you are the sender. **Save**.
5. Mail an invoice (PDF) to your Outlook address from an address at **another** mail service: one at a domain of its own, or Gmail.
   Not from another Outlook, Hotmail or Live address, and not from one that somebody signs in to Purser with.
6. Look at the card. "The mail server confirmed who sent it": go on. "Could not confirm": see below.
7. Purser: pay this first invoice yourself. From then on this supplier, this account and this address are known.
8. **Security settings**: set what Purser may pay without a signature. Then **Paid by itself**: the most for one invoice, a day and together. Sign in to Purser with a free mailbox? Then it
   also asks for your company's own mail domain, such as `northwind.com`: without it a colleague who forwards cannot be told from
   a supplier, and nothing that comes by mail is paid by itself. Sign it with your passkey.
9. Mail the next invoice, with another number and amount. Nobody presses anything.

Test money only. What makes an invoice wait all the same: [payment-controls.md](../security/payment-controls.md#5-paid-by-itself-by-a-rule-the-cfo-signed).

**A supplier at the same mail service as your mailbox always waits.** When an Outlook.com mailbox hands on a mail from another Outlook.com
address, everything that could show the sender (the envelope, the signature) is Outlook's own, for a forged mail just as for an
honest one. The same goes for Gmail to Gmail, iCloud to iCloud, and your own domain through your own mailbox. Such a supplier mails
straight to your Purser address. A supplier with a domain of his own is not touched by this.

**When the sender could not be confirmed.** Outlook.com hands the mail on under its own name (SRS), so only the supplier's own
signature (DKIM) still shows who wrote it. It is missing when the supplier's domain signs nothing, or when the mailbox changed the
mail on the way. Microsoft's documentation does not say that a rule leaves it whole, and one of its engineers wrote in 2017 that it
did not; the card shows it for your own mail. Such an invoice waits for a person, every time. Where the domain's own rules ask
receivers to refuse such mail, Cloudflare turns it away and nothing comes in at all. Then let that supplier mail straight to
your Purser address, or use Gmail. The card also shows what Microsoft had written of the sender. That is only told, and ends no hold
([`exchangeSays`](../../src/lib/exchangeSays.ts)).

**The record of a real mail.** All of this is built on what the providers document. What their servers really write is put on record with
one real mail: on the card, **Save this mail** (the file stays on your own computer), then

```sh
npx tsx scripts/mail-record.ts mail-as-it-came-in.eml outlook            # shows the record: read it
npx tsx scripts/mail-record.ts mail-as-it-came-in.eml outlook --write    # adds it to docs/evidence/redirected-mail.json
```

The record holds which server wrote which line and for which domain it speaks, in placeholders ([`mailShape`](../../src/lib/mailShape.ts)):
no name, address, subject or word of the mail. None is made yet. Before a real company uses this, one is needed for each mailbox.

What is built and what is not (20 Nov 2026):

- **Built, tested with stand-ins:** the address per company, a daily quota (500 messages, 500 MB), duplicates queued
  once, unknown addresses refused (`cloud/src/mail.ts`); and, new, Gmail's forwarding confirmation code shown to the
  company's owners in Settings (below).
- **Built, tested with header fixtures: sender checks (SPF, DKIM, DMARC).** Purser reads the result Cloudflare Email
  Routing writes on arrival (`src/lib/mailAuth.ts`), never one the sender wrote, and SPF or DKIM of another domain than the
  From line's does not count. An invoice from a message that fails
  them, or carries none, waits for a person (`sender_unverified`); a pass lowers no other check. Forwarding breaks SPF
  (the message then comes from Google's or Microsoft's servers); DKIM usually survives, and Gmail and Microsoft 365 add
  ARC seals. Rules and limits: [payables.md](../payables.md).
- **A pilot company's day.** Mail from suppliers it has not paid before counts against nothing and has places for 50
  invoices a day, 20 from one sender. Mail its own mailbox forwards has 50 of its own when the forwarding server writes the
  company's domain, or a member's address, on the envelope, as Gmail's automatic forwarding is known to do (not checked
  live). A rule that keeps the supplier on the envelope cannot be told from a stranger's mail and shares those places. Any
  more waits, and is filed on a later day by itself: at the next daily job for a sender that passed the checks, unless
  many other such senders, or many companies' e-mail, wait before it
  ([cloud.md](../cloud.md), "Fair use").
- **Built, tested with made-up mails as the providers document them (1 Jan 2027):** the whole way of a mail that Outlook.com,
  Microsoft 365, Gmail or iCloud hands on, from the raw message to a payment by the signed rule
  ([cloud-mailbox.test.ts](../../test/cloud-mailbox.test.ts)).
- **Not tested live:** the mail domain is routed since 18 December (`in.purseragent.com`, [cloud.md](../cloud.md)), and no
  invoice forwarded from Gmail or Outlook is on record yet.

## Gmail (a personal Google account)

1. Gmail, the gear, **See all settings**, **Forwarding and POP/IMAP**, **Add a forwarding address**: enter the
   company's Purser address. Gmail sends a confirmation code to that address.
2. Purser Cloud, Settings, Company, **Connect your mailbox**: the code appears there ("Gmail's code for you@gmail.com:
   123456789"), within a minute. Only the code and the Gmail address are read from that message; its links are never shown.
3. Back in Gmail, enter the code and **Verify**.
4. Forward invoices only, not all your mail: Gmail search box, **Show search options**, "Has the words":
   `(filename:pdf OR filename:xml) (invoice OR factuur OR rechnung)`, "Has attachment" ticked, **Create filter**, **Forward it to** the
   Purser address, **Create filter**.

## Google Workspace (an administrator, for a shared mailbox such as invoices@company.com)

No code is needed this way, and it does not depend on one person's settings:

1. Google Admin console, **Apps**, **Google Workspace**, **Gmail**, **Routing**, **Configure** (or **Add another rule**).
2. Messages to affect: **Inbound**. For: the invoices mailbox (envelope recipient, or the group).
3. Also deliver to: **Add more recipients**, **Add**, Advanced, the Purser address. **Save**.

If users forward their own mailboxes instead, the setting "Allow users to automatically forward incoming email to
another address" (Gmail, End User Access) must be on.

## Outlook.com (a personal Microsoft account)

1. Outlook on the web, the gear, **Mail**, **Rules**, **Add new rule**.
2. Condition: **Has attachment**, and add **Subject includes** `invoice` (or `factuur`).
3. Action: **Redirect to** the Purser address (Redirect keeps the supplier as the sender; Forward makes you the sender).
   **Save**. No confirmation code is sent, as far as Microsoft's pages say.

Or hand on everything: the gear, **Mail**, **Forwarding and IMAP**, **Enable forwarding**, the Purser address, keep a copy. Not
both: with forwarding on, a rule that redirects may not work. A rule does not look in **Junk Email**, so look there when nothing comes.

## iCloud Mail

1. icloud.com/mail, **Settings**, **Rules**, the plus. Give the rule a name.
2. Under **Message**: the subject contains `invoice`. Under **Action**: forward to the Purser address. **Add**.

Apple says a new rule can take 15 minutes. **Mail Forwarding** in the same place hands on everything. Whether Apple keeps the
supplier's signature whole is not on record; the card shows it.

## Microsoft 365 (Outlook for work)

Set the same rule as for Outlook.com in the mailbox. Microsoft 365 blocks automatic forwarding to outside addresses by
default, so an administrator allows it once, for that mailbox only:

1. Microsoft Defender portal, **Email & collaboration**, **Policies & rules**, **Threat policies**, **Anti-spam**.
2. **Create policy**, **Outbound**: name it "Forward invoices to Purser", apply it to the invoices mailbox only.
3. **Forwarding rules**, Automatic forwarding rules: **On - Forwarding is enabled**. Save.

Without this, the rule runs but the message is refused with "550 5.7.520 Access denied, your organization does not
allow external forwarding". A transport rule (Exchange admin center, **Mail flow**, **Rules**, "Bcc the message to")
is the other way, and also needs no per-user setting.

## Check that it works

Send one PDF invoice to the mailbox you forward. Within a few minutes it is in Purser Cloud, Invoices. If not:
Settings, "Your connections", "Invoices by e-mail" must say connected; the runner (or the cloud's engine) must be
running to file it. A pilot company also sees in Settings, under the address, how many e-mails wait for a later day and from whom.
