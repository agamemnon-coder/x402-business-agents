# Who said what: the verdicts on one invoice, and what did not count

Purser's team works on every invoice: a reader, sometimes a stronger or a second one, Purser's own checks, the Checker, the
Coder, the Payer and a person. They do not always agree. An invoice's page in Purser Cloud shows what each of them said, in the
order it happened. A word that did not count is struck through and says who overruled it. The last line says whose turn it is.

It is reading only. No model writes it, nothing in the engine reads it, and there is no button in it.

| Part | Where |
|---|---|
| The rules: events in, at most seven lines out | [src/ui/whoSaid.ts](../src/ui/whoSaid.ts), pure |
| The route, `GET /v1/invoices/{id}/who-said` | [cloud/src/whoSaid.ts](../cloud/src/whoSaid.ts) |
| The column on the page, a file of its own that comes after it | [cloud/src/consoleWhoSaid.ts](../cloud/src/consoleWhoSaid.ts) |
| The reader, the second reader and the Coder on the Agents page | [cloud/src/agentRoster.ts](../cloud/src/agentRoster.ts), [cloud/src/consoleData.ts](../cloud/src/consoleData.ts) |

## The three rules

1. **No line without its record.** A step that wrote no event has no line, and nothing takes its place. When the log holds none of
   them, the column says "Not recorded for this invoice" and nothing else. Nobody is then said to have agreed.
2. **No quarrel that was none.** A word is struck through only where the row itself says that it did not count: `overridden` on the
   Checker's decision, `plan_stands` or `overridden` on the Payer's, a coding that code refused, a reading that was not used. Two
   who both said stop agree. When everybody agreed, the page says so in one line, in the closed part at its end.
3. **Only what may be shown.** Every row passes `publicEvent` ([src/engine/events.ts](../src/engine/events.ts)) first: an account by its last
   four, no prompt, no whole answer of a model. People stand by their role, never by name. The Checker's own reason is shown in
   quotes, as its own words, and set as text.

## What it reads

| Rows of the log | Their subject |
|---|---|
| `ap.received`, `ap.checker_decided`, `ap.coded`, `ap.payer_proposed`, `ap.corrected`, `ap.hold_cleared`, `ap.do_not_pay`, `ap.status` | the invoice |
| `ap.checks`, `ap.reading_escalated`, `ap.reading_not_used` | the document's SHA-256 |
| `claude.read`, `claude.fallback` (and the same of another reader) | `ap.read:`, `ap.reread:`, `ap.scan:forward:`, `ap.scan:reverse:` or `ap.scan:second:` with the first 16 of that SHA-256 |
| `proposal.approved`, `proposal.rejected`, `proposal.cancelled`, `proposal.expired`, `proposal.needs_reapproval` | the payment's proposal |

Two lines do not rest on their row alone, because the invoice moves on and no such row is written again:

- **Purser's checks.** `ap.checks` is written when the invoice comes in. A copy that arrives later, a correction, an added
  supplier or an owner's go-ahead changes what holds it. So the line says what holds the invoice now, from the invoice's own
  findings. When nothing of the first check holds it any more, the line says what it was "when it came in", struck through.
  "Nothing found" never stands beside a finding of code that holds the invoice.
- **The Checker.** Its own stop stands for as long as it is on the invoice, also when it was asked again and said pay, or gave no
  answer. The line shows that stop.

A signature that was cancelled, ran out of time or needs a new one is struck through too, and says which.

The last line, `ball`, comes from the invoice as it stands: held is a person's, held is the
supplier's only while its question waits for an answer ([supplier-questions.md](supplier-questions.md), "Whose turn it is"), an invoice
that takes the place of a refused one is an owner's, waiting for a signature is the CFO's (or an owner's in a company with no CFO), signed and on its way is Purser's, and
paid or refused is nobody's. Where the company pays from its own bank, Purser sends nothing: after the signature a person uploads
the file, once that bank has the payment it is nobody's turn (`at: "bank"`), and once it is booked it is done.

## The answer

`GET /v1/invoices/{id}/who-said` needs `read`. `?lang=en` or `?lang=nl` chooses the words; without it, the company's language.
Beside what the API's description names, each line has `name` and `word` (who and what, in words), and `times` when the same
question was asked more than once. `agreed` and `disputed` say in one word how it went.

## Limits

- An invoice that a company's own runner sent, or one from before these events, has fewer lines, or none.
- With another reader than Claude (the sandbox on Azure) the Checker, the Coder and the Payer do not run, so they have no line.
- The Coder's line does not say when a booking was remembered from an earlier one: that is not on the list of what may be shown.
- Whether the CFO or an owner signed is told only where it is certain: the row names the key's person, one person of the company has
  that name, and got no other role since. The name is compared on the server and is not in the answer. In every other case, such as
  an approval on a company's own runner, the line says "a person".

Tests: `test/who-said.test.ts`, `test/who-said-cloud.test.ts`, `test/who-said-moved.test.ts`, `test/question-to-payday.test.ts`, `test/browser/who-said.check.ts`.
