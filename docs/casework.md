# The Caseworker: a held invoice, half solved before you open it

Purser holds an invoice when a check finds something. The Caseworker then looks at it, beside everything else, and says which one step
would help. At the top of the invoice stands one sentence with what it rests on and one button: "This is order PO-118. €400.00 of €500.00
came in. Ask who received the rest." Home says how many are worked out. Test money only.

It proposes, and a person presses. It pays, approves, links, releases and refuses nothing.

## What it looks at, and what never

| Held because | What it can say |
|---|---|
| The invoice asks more than came in on its order | Ask who received the rest; or ask the supplier, when it asks more than was ordered |
| It names no open order, or several | Which open order of this supplier it is for; or whom to ask |
| It names an order that is closed, or one that Purser does not know | That, and whom to ask. No other order is offered because its amount happens to fit |
| It may be another invoice again | That it is the same bill, or that somebody has to say so |
| It is not clear which amount is the VAT | Ask the supplier |

An unusual amount is a note and never holds an invoice by itself; beside one of these it changes nothing.

**Never** for fraud, the bank account, the sender, hidden or steering words, or a word of the Checker, and not for an invoice with one such reason
or note beside an innocent one. A reason nobody decided on counts as one of those (`src/ap/caseCore.ts` `workable`).

## Code first, then a model, then nothing

1. **Code** knows an order by its number, also when it is written otherwise ("PO 118", "order 118"), or by its exact amount when only one order has
   it. It knows a copy by the same number written otherwise and the same amount, or by the same date, lines and amount.
2. **A model** is asked only where code cannot tell: two orders that fit, or the same amount under another number. It gets the invoice's text
   and a list of this supplier's open orders, or of the invoices a check named. It answers with one step and one id from that list. It has one
   tool, which does nothing but take that answer. At most USD 0.05 and a minute for one invoice, and only with room to spare under the company's own caps.
3. **Nothing** is said when nobody can tell. Then the invoice stands as it stood before there was a Caseworker. The same when the model is down,
   off or over its budget; it is tried again after six hours.

The sentence, the amounts and the mail are written by code from the ledger (`src/ap/caseWords.ts`). No word and no amount is a model's.

## What holds it back

| Rule | Where | Test |
|---|---|---|
| An order of another supplier, a closed one or one that is not there is refused, whoever names it | `checkAnswer`, `openOrdersOf` | `test/casework.test.ts` "what the model may not bring about" |
| No receipt of goods carries two payments: what an invoice may ask and what it uses up are about the same order, and move together when that changes | `orderOf` in `src/ap/purchaseOrders.ts`, `recheck` in `src/ap/inbox.ts` | "one receipt of goods carries one payment" |
| A note that VAT was not expected stays, and so does the signature it asks for. Its order is worked out beside it, and VAT on top of an order is then no explanation: the supplier is asked. A bill held for that VAT itself is not looked at | `BESIDE`, `VAT_NOTE` in `src/ap/caseCore.ts` | "VAT where none is expected, beside an order to work out" |
| Closing an order lets no bill go that waited for it. It stays held, says what never came in, and an owner's passkey over that reason ends it, as for other holds that a look answers; its payment then asks a signature | `closedWhileHeld` in `src/ap/purchaseOrders.ts`, `recheck` | "a closed order lets nothing go", `test/casework-cloud.test.ts` |
| A new bill that names a closed order gets that as a remark, in the same words, and asks a signature. Not the last bill of an order whose goods came in and were not asked for yet | `closedNote` in `src/ap/purchaseOrders.ts` | the same |
| A link that ended, taken back, by a correction or because its order was closed, does not come back | `linkedOrder` | the same |
| Whatever happens, and in whatever order, the bills that are ready on one order never add up to more than what came in on it | `orderOf`, `linkInvoiceToOrder` | `test/order-walk.test.ts`, a random walk with a recount of its own |
| Words that cannot be read say nothing: no guess, no link. A scan's words are its transcription | `checkedWords` | the same |
| No sentence says that an invoice names no order: it says that it names no *open* one | `caseSays` | "what it says of an order's number is true" |
| Words in the invoice that say what to answer change nothing | `casePrompt`, `checkAnswer` | the same |
| An answer about an invoice, an order or a copy that changed meanwhile is not used, and not shown | `caseSha256` | "an answer that comes after..." |
| An invoice it looked at is never paid by [the self-pay rule](security/payment-controls.md), whatever becomes of it | `workedOn` in `src/engine/selfPay.ts` | `test/casework-cloud.test.ts` |
| Filing an invoice, and every other action, goes on without waiting for it | `caseworkSoon` in `src/engine/host.ts` | "filing an invoice does not wait for the model" |
| It reads an outside party's words, so it is handed no tool that acts | `src/agentSeparation/capabilities.ts` | "it runs as a reader..." |

Each look is one row in the company's audit log (`ap.case_made`): the step, the id, whether code or a model said it, and a hash of what it rested on.

## The button

Each is a route with the rights it had. Every check runs again after it, and the payment is signed or paid by the company's limit as any other.

| Step | The button | Route |
|---|---|---|
| Which order it is | "Yes, this is PO-118" | `POST /v1/engine/purchase-orders/link` |
| Who received it | "Ask a colleague": your own mail program opens with the mail written. After that, "It came in" | `POST /v1/engine/invoices/{id}/notes`, then `POST /v1/engine/purchase-orders/receipt` |
| The same bill | "Do not pay this one", final, in two presses | `POST /v1/engine/invoices/{id}/do-not-pay` |
| Ask the supplier or a colleague | The mail, sent by the person | `POST /v1/engine/invoices/{id}/notes` |

`/link` is the one that is new: until 1 January 2027 a person could not say which order an invoice was for. It stands with the other presses on
an order, for the same people (a signed-in owner or AP clerk; a key is refused). It is refused for an invoice that names its order itself, one
that does not wait for an order, and an order of another supplier or currency. The invoice may then ask what came in on that order, less what
others asked, and no more. It is refused too when the invoice asks more than is left of the order, names a closed one, is linked already (of two
people at once, one wins), or when its words cannot be read. A correction takes the link away, and so does `POST /v1/engine/purchase-orders/unlink`,
"That is wrong", while nothing of the invoice is filed for payment. When the order that the invoice names itself is recorded later, that one counts.

"It came in" notes what has to be in for this invoice and for the others that wait for the same goods, and says so first. It is refused when somebody
noted something in between, so the same goods are not noted twice.

A mail to a supplier does not say for how much you ordered or what others asked, and promises no payment. Beside the button stands: use the address
you already had, not the one on this invoice.

## What was measured

Forty made-up held invoices, each with the answer written down beforehand ([record](evidence/casework.json), made by `npx tsx scripts/casework-record.ts`).

| | Invoices | Right | Wrong | Cannot tell |
|---|---|---|---|---|
| Code alone | 32 | 30 | 2 | 0 |
| All forty, with a script in the model's place | 40 | 35 | 3 | 2 |
| All forty, with no model at all | 40 | 31 | 2 | 7 |

**How good a model is at it was not measured.** A script answered in its place, right and wrong as written in advance, to see that a wrong answer is
held to the list. The two that code has wrong are there on purpose: an amount that is an order's by chance, and two equal bills on one day that were both
ordered. Both say "looks like", and the person who presses decides. Four more, held for an account or for words that steer, were not looked at.

Real invoices are messier than these. Nobody outside Purser has used it yet.
