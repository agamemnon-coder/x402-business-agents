# The question that comes back

An invoice whose amounts do not add up cannot be paid, and only its supplier can put that right. Its page in Purser Cloud
now carries the whole round: the finished mail, the day to ask again, the corrected invoice beside the first one, and one
press that ends the old one. Code writes all of it. No model is asked, and Purser sends nothing.

## What a person does

1. They open the stopped invoice. Under "What to do now" stands what is wrong ("The amounts do not add up: € 35.00 too
   much.") and the mail, in Dutch and in English. They look at the invoice first, because Purser may have misread it.
2. They send the mail from their own address and press "I asked it". Purser keeps who, when, for which findings and the
   day to ask again. It does not keep the text: it cannot know what was really sent.
3. On that day a shorter second mail stands there, and Home says so in one closed line. After the second there is no third:
   the page says to call.
4. The corrected invoice comes in. Its own page says that it looks like the answer. The first one shows both side by side,
   and of each point asked whether it fits now, is still wrong, or could not be checked.
5. "This one replaces the old one" marks the old invoice as not to be paid. The new one then waits for an owner's passkey,
   and its payment for its own signature. That press pays nothing. From then on every screen says what the new one is ("Takes
   the place of AP-0001: an owner checks it"), not that somebody refused it.

## Whose turn it is

One function says it (`turnOf` in [cloud/src/questions.ts](../cloud/src/questions.ts)), and every screen reads it: this page, the last
line of [who said what](who-said-what.md), the [payment day](payday.md), the list of invoices (`asked`) and Home.

| The open question | Whose turn | `next` |
|---|---|---|
| asked, its day has not come, no answer | the supplier's | `wait` |
| an answer came in, right or wrong | a person's | `compare` |
| the day came | a person's | `again`, after the second time `call` |
| another later invoice of this supplier goes on to its payment, or was paid: it may be the right one under another number | a person's | `look` |
| a mail can put nothing right any more: the reading was corrected, something about the account was found, the supplier's agent sends a correction | a person's | `look` |

While it is the supplier's turn the invoice stays stopped, but nobody is told to look at it: Home and the menu do not count it,
and the payment day lists it under "With the supplier". When the invoice is not stopped any more, the question is over at once.

## When there is no mail

One function decides (`askable` in [src/ap/supplierQuestion.ts](../src/ap/supplierQuestion.ts)). Everything that stops the
invoice has to be one of three findings: `sum_mismatch`, `totals_mismatch`, `missing_fields`. Next to them there may be no
word, also not a mere note, about the bank account, the sender, fraud, a text that steers, hidden text or a look-alike. Then
a person calls, as before. A supplier who is not on file yet is one of those. A finding nobody decided on gives no mail either.

There is also none for a credit note, a company's own bill in the sandbox, a practice copy, an invoice its supplier's agent
is correcting, and one that is not stopped.

The mail never holds an IBAN, an address or a link. Of the supplier's words it repeats only the invoice number, and only
when that reads as one: at most one word, no host or address in numbers, no word that asks for something. In doubt the mail
names the day instead. For a scan it names no amounts, because a model read them.

A limit: an account number that is no IBAN and stands there alone (`0532013000`) looks like any invoice number. It is left out
where the engine shows how the invoice's own account ends, which is in a sandbox company only.

## The day

Five bank days later, or two bank days before the due date when that is sooner, and never before the next bank day
([src/lib/bankDays.ts](../src/lib/bankDays.ts)). A caller of the API may name another day, 1 to 60 days ahead.

## What counts as an answer

An invoice that came in after the first question and that the engine stopped as this very invoice again: the same supplier
and the same number. Nothing else may stop it but what was asked. Two are shown both; Purser chooses none.

"Fits now" needs proof, not the absence of a finding (`fits`). The subtotal and the VAT were read and make the total, and
that is not the total that was wrong. After lines that did not make the total, it is what those lines came to. Otherwise the
page says "Not checked", asks the person to look, and does not offer to replace the old one. So a right invoice without a
printed subtotal or VAT is not confirmed either: the person ends the old one with "Do not pay this".

Not recognised by itself: a corrected invoice under a new number, also when its total is the same, since next month's bill
looks like that too. It stands under "Other invoices of this supplier" with its state, in every state but refused, and a person
points at it. No check holds such an invoice, so it goes on to its payment while the old one still waits. So as soon as one of them is
ready, waits for a signature or was paid (`why_not: other_invoice`):

- it is a person's turn, and no second mail goes: "we do not have it yet" may be untrue;
- the page shows that invoice and asks whether it is for the same thing. Then "Do not pay this" ends the old one; if not, the person
  closes the question and calls;
- an owner who would carry on with the old one all the same is told of the others before the passkey, in the words of the
  confirmation itself: "it would be paid twice". Purser says it and does not decide it.

This is strict: next month's ordinary bill takes the turn from the supplier too. That costs a look; the other way costs a payment.

## Where it is

| Part | File |
|---|---|
| The rules, the mail, the day, the matching (pure) | [src/ap/supplierQuestion.ts](../src/ap/supplierQuestion.ts) |
| The rows and the three routes | [cloud/src/questions.ts](../cloud/src/questions.ts) |
| The page's part, a file that only a stopped invoice loads | [cloud/src/consoleQuestion.ts](../cloud/src/consoleQuestion.ts) |
| Home's line, from the list itself | `askedFold` in [cloud/src/consoleToday.ts](../cloud/src/consoleToday.ts) |
| Closing what ended, each night | `closeEnded`, called in [cloud/src/edge/autopilot.ts](../cloud/src/edge/autopilot.ts) |

Only a signed-in person with the right to handle invoices says "I asked it"; a key, an agent and an AI connection get 403.
No check, hold or payment reads a row of `supplier_questions`.

Tests: `test/supplier-question.test.ts`, `test/supplier-question-cloud.test.ts` and, in a browser,
`npx tsx test/browser/supplier-question.check.ts [folder for pictures]`. The whole way, from the wrong invoice to one payment on
the payment day, with every screen held against the others and eight ways it goes wrong: `test/question-to-payday.test.ts`, and in a
browser on `npm run local`: `npx tsx test/browser/question-to-payday.check.ts [folder]`.
