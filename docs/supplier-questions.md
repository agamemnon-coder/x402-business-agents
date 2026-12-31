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
   and of each point asked whether it fits now.
5. "This one replaces the old one" marks the old invoice as not to be paid. The new one then waits for an owner's passkey,
   and its payment for its own signature. That press pays nothing.

## When there is no mail

One function decides (`askable` in [src/ap/supplierQuestion.ts](../src/ap/supplierQuestion.ts)). Everything that stops the
invoice has to be one of three findings: `sum_mismatch`, `totals_mismatch`, `missing_fields`. Next to them there may be no
word, also not a mere note, about the bank account, the sender, fraud, a text that steers, hidden text or a look-alike. Then
a person calls, as before. A supplier who is not on file yet is one of those. A finding nobody decided on gives no mail either.

There is also none for a credit note, a company's own bill in the sandbox, a practice copy, an invoice its supplier's agent
is correcting, and one that is not stopped.

The mail never holds an account number, an address or a link. Of the supplier's words it repeats only the invoice number,
and only when that reads as one. For a scan it names no amounts, because a model read them.

## The day

Five bank days later, or two bank days before the due date when that is sooner, and never before the next bank day
([src/lib/bankDays.ts](../src/lib/bankDays.ts)). A caller of the API may name another day, 1 to 60 days ahead.

## What counts as an answer

An invoice that came in after the first question and that the engine stopped as this very invoice again: the same supplier
and the same number. Nothing else may stop it but what was asked. Two are shown both; Purser chooses none.

Not recognised by itself: a corrected invoice under a new number, also when its total is the same, since next month's bill
looks like that too. It stands under "Other invoices of this supplier", and a person points at it.

## Where it is

| Part | File |
|---|---|
| The rules, the mail, the day, the matching (pure) | [src/ap/supplierQuestion.ts](../src/ap/supplierQuestion.ts) |
| The rows and the three routes | [cloud/src/questions.ts](../cloud/src/questions.ts) |
| The page's part and Home's line | [cloud/src/consoleQuestion.ts](../cloud/src/consoleQuestion.ts) |
| Closing what ended, each night | `closeEnded`, called in [cloud/src/edge/autopilot.ts](../cloud/src/edge/autopilot.ts) |

Only a signed-in person with the right to handle invoices says "I asked it"; a key, an agent and an AI connection get 403.
No check, hold or payment reads a row of `supplier_questions`.

Tests: `test/supplier-question.test.ts`, `test/supplier-question-cloud.test.ts` and, in a browser,
`npx tsx test/browser/supplier-question.check.ts [folder for pictures]`.
