---
slug: supplier-new-bank-account
lang: en
published: 2026-12-24
updated: 2026-12-24
description: Do not reply to the mail and do not pay yet. Call a number you already had, write down who confirmed, and only then change the account. With sources.
---

# A supplier has a new bank account: what do you do?

**Short answer:** do not pay yet, and do not reply to the message. Call the supplier on a number you already had. Change
the account only after a person there has confirmed it.

## Five steps

1. **Do not reply to the mail.** Someone else may be reading the supplier's mailbox, and then that person answers you.
   Do not call the number on the new invoice either.
2. **Find an old number.** Look in your own supplier list, a contract or an invoice you paid before. The Dutch Chamber of
   Commerce says the same: use the contact details in your own records, not the ones on the invoice
   ([KVK, in Dutch](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/)).
3. **Call.** Ask for someone you know there. Let them read the new account number to you; do not read it to them.
4. **Write down who confirmed.** Their name, the number you called, where you found that number, and the date.
5. **Only then change the account.** Have a second person look at it first. Commerzbank advises a fixed process and four
   eyes for changes like this
   ([Commerzbank, in German](https://www.commerzbank.de/hilfe/sicherheit-onlinebanking/payment-diversion/)).

## What a payee name check proves

Your bank compares the name you typed with the account number. Before you pay you see one of four results: match, close
match, no match, or other ([ECB](https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html)).

A match says that the name and the account belong together. It does not prove:

- that your supplier asked for this change;
- that this is the account you paid before;
- that the invoice is real, or that the amount is right.

So make the call, also after a match. An e-invoice does not change this: a valid one has the right format, and can still
carry the wrong account.

## The facts, with their source

Every outside page linked on this page was read on 24 December 2026.

- **44% of 350 organisations** were victims of invoice fraud, in a survey at the start of 2026 by Allianz Trade, a company
  that sells credit insurance. We read it at KVK, not in the survey itself
  ([KVK, in Dutch](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/), updated
  19 November 2026, read 24 December 2026).
- **Only the account number is wrong.** KVK describes copies of a real supplier's invoice where everything else is right
  (the same page, read 24 December 2026).
- **2.2 billion euro** was lost to fraud with credit transfers in the European Economic Area in 2024, 16% more than the
  year before. Users bore about 85% of it. This counts consumers too, and every kind of fraud, not only invoices
  ([EBA and ECB, 15 December 2025](https://www.ecb.europa.eu/press/pr/date/2025/html/ecb.pr251215~e133d9d683.en.html),
  read 24 December 2026).
- **Since 9 October 2025** the payee name check applies to banks in the euro area
  ([ECB](https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html), read
  24 December 2026).

## Already paid?

Call your bank at once, and report it to the police. In the Netherlands, tell the Fraudehelpdesk too. KVK names all three
([KVK, in Dutch](https://www.kvk.nl/veilig-zakendoen/controleer-je-rekening-trap-niet-in-factuurfraude/)).

## What Purser does

An invoice with another account than the one on file is held ([fraud defences](../../security/fraud-defense.md)). In Purser
Cloud, nothing is paid to a new or changed account until a person has called the supplier on a number that does not come
from the invoice or its e-mail, and has recorded the call with a passkey
([the code](../../../src/policy/callbackVerify.ts)). A "yes" by e-mail does not count. This is on by default for a company;
the CFO can switch it off ([the default](../../../src/policy/companyDefaults.ts)). In the demo and the trial it is off.

In our own test of 21 December 2026, an invoice with only the account number changed was blocked
([record, attack 36](../../redteam/rerun-2026-12-21.md)).

Test money only: Purser has no customers yet ([business model](../../business/model.md)), and no outside firm has tested it.
