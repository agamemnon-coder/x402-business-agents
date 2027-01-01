# The payment day

An owner chooses a day and an hour once. On that day one message says how many invoices are ready, and one page shows them in
three groups. One press files the chosen ones as one batch, and the CFO signs that batch with the passkey, as every batch.
It is code, without a model, and test money only. Nothing is on until an owner sets it.

## The page (`#/payday`)

`GET /v1/payday` works the list out from the engine's own invoices (`src/payouts/paydayList.ts`):

| Group | What is in it |
|---|---|
| Pay now | ready, and late or with its last day before the next payment day; or a discount the supplier prints ends before it |
| Can wait | ready, with the last payment day it can wait for |
| May have been paid already | ready, but a payment of it may be out, by the company's own copy of the record or by a line on the bank's statement: no box, in no count and no total. Look at your bank first; its own page is where a person decides |
| Look at these first | stopped by a check, at most ten, with the reason Home gives |
| With the supplier | stopped too, and its supplier was asked for a better one: nobody has to look until that comes ([supplier-questions.md](supplier-questions.md)) |

- The last day of an invoice is its due date, or the bank day before it when no euro payment runs that day: a weekend, or one
  of the six days on which TARGET is closed (`src/lib/bankDays.ts`). The payment day moves in the same way.
- No tick is set for an invoice without a due date, or one that a check noted something about. A person sets it. What an owner
  carried on over with the passkey is decided, so it takes no tick away.
- No tick either for one that may be the same bill as another invoice of its supplier, after a corrected one was asked for. The line says
  which one ([supplier-questions.md](supplier-questions.md), "When both can be paid").
- A warning that comes while the page is open takes away the tick the list had set by itself, and one a person set before they could read it.
- Never on the list: a credit note, a company's own bill with a real account, a practice copy, an invoice paid at the own
  bank, and anything that waits for a signature.
- Without a fixed day the page looks a week ahead, by the last day an invoice can be paid, not by its due date.
- What a person took the tick off stays off that day, in that tab: also after they looked at an invoice and came back, after the day is
  saved, and after a request ran out.
- At most twenty go in one batch; the next twenty can follow after the signature.

The button calls `POST /v1/engine/batch`, the route that was there. Each invoice is planned and checked again, and one that
was paid, refused or stopped in between stays out, with the engine's reason. One that may have been paid already
stays out too, whoever asks for it: the page and the route ask one function (`mayBeOut` in [cloud/src/billState.ts](../cloud/src/billState.ts)).
The page sends the amounts it showed. When one of them is another amount by then, nothing is filed and the page shows the list as it is
now. How much and how many wait for the signature comes from the request itself, not from the page. The page signs nothing: it links to the batch's
own page. It does not promise that there is enough money; a line that does not fit is left out.

What was filed and nobody signed yet is in none of the groups. The page says how many wait for a signature and leads to them. When
the time of a request is over while the page is open, or was over before it opened, the page asks the engine to follow its payments
and lists what is free again; only for somebody who may file.
That nothing is due is said only when nothing waits, nothing is stopped and no open invoice is due in the days it looks at.
One signature is promised only for one batch. After the press the page says that the request goes to the company's channels
when a target, a chat channel or the webhook is on; that somebody read it, Purser does not know.

## The messages

They go to the company's alert targets (Connections, Alerts), in the company's language. They hold counts, a total per
currency, for one lapsed request its invoice's number, and one link to Purser. No supplier's name, no account, no button.

| Message | When |
|---|---|
| Payment day | at the hour that was set, in Amsterdam: what is ready, how much, how many still need a person |
| Short message | at the same hour on another bank day, only when something was stopped or not signed in time since the last one |
| Not signed in time | within about five minutes after a request ran out, without a setting; a batch is one message |

- One row in `told_messages` is written before a message is sent, so there is at most one a day, and one for each request that
  ran out. A stop in between loses a message; it never sends two.
- An hour that was missed is made up for later that day, never the next day.
- A new supplier is counted by itself, not as stopped. An invoice whose supplier has to answer is not counted as waiting for a person.
- "Time to ask a supplier again" counts only questions whose day came without an answer, on an invoice that is still stopped.
- An invoice of which a payment may be out already, or of which nobody knows, is not counted as ready and its money is in no
  total: it waits for a person, as on the page. When its request ran out, the message never says that nothing was paid and
  never asks for a new request, but to look in Purser first.
- "Ask again" is said only when every invoice in the message is ready. One that a check stopped since is looked at first.
- A company of `/try`, the demo company, a closed company and a frozen platform send nothing. A target in its first day
  hears nothing.
- The hour's room for these messages is their own, so they never take the place of an approval alert.

**The clock files nothing.** It runs every five minutes (`cloud/src/payday.ts`), and its code has two calls to the engine:
read the invoices, and follow the payments. A request still lives twenty minutes, and one that ran out is never filed again
by itself.

## Checks

`npx vitest run test/payday-list.test.ts test/payday-page.test.ts test/payday-cloud.test.ts test/payday-message.test.ts`, and in a browser
`npx tsx test/browser/payday.check.ts <folder>`. The way of one wrong invoice up to here: `test/question-to-payday.test.ts`.
