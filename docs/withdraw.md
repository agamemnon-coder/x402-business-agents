# Saying no to a payment, or taking a request back, before it is signed

Built 24 Dec 2026, after a separate review tried to break the design. Test money only. It pays nothing, approves nothing and gives nobody a right.

**Two acts, one route.** `POST /v1/engine/proposals/{id}/withdraw { as, reason? }`

| `as` | Who | The proposal ends as | The bill |
| --- | --- | --- | --- |
| `take_back` | the person who filed it | `NEEDS_REAPPROVAL` | `ready` again, or held if a check holds it now |
| `no` ("Do not pay this") | the CFO, or an owner | `REJECTED` | `rejected`, and marked: a person said no. Closed until a person opens it again |

Both end states exist already, are terminal in the state machine (`ALLOWED`) and need no migration.

## When it is allowed

In one immediate transaction (`withdrawPending`, `src/policy/withdraw.ts`), all of these, or nothing changes:

| Found | Answer, and the way that does work |
| --- | --- |
| Withdrawn before | Calm: already taken back, or already said no to, when, and whether the bill is open. Nothing is written twice |
| `APPROVED` | It is signed. Cancel it |
| `EXECUTING`, `EXECUTED`, `FAILED` | It is on its way, or was sent. It can not be taken back here |
| `EXPIRED`, `SUPERSEDED`, closed | It is over already; nothing waits |
| A decision, a first signature of two, or a first key of two | Somebody signed. The second person does not sign; it ends by itself at its time |
| A transfer row, a money step, a held reservation, a conversion, or a bank file | Something may have left. Look it up |
| A line asked for by itself while its batch waits | Say it of the batch |
| Not a payment (a policy change, a new supplier) | Not this way |

A batch goes with all its lines and all their bills, or not at all: every line passes the same table, but for its last row
about batches. The guard is its own (`outsideRecord` counts any batch line, so it would refuse every batch).

## Who

A person's own passkey session. Refused: every API key, MCP, A2A, an AI's ask, and a sign-in with an outside account
(it reads only). The filer is the user id the route takes from the session, never from the body; it is written in
`proposal.created` (`filed_by`), in the proposal's own transaction: on a batch, on each of its lines, and on the batch that
replaces it when a line is taken out. A request a key filed, and one from before this
change, has no filer: only the CFO or an owner can say no to it. No passkey is asked for: saying no only tightens, and
nothing it does sets another payment free (below).

## The bill afterwards

- **No code signs it later.** Once a person took it back or said no, code never approves a later payment of that bill
  within the limit to pay alone: asked in `payAlone` by the bill's id, and again in `approveWithinLimit` by the supplier and
  number in the terms, since the bill is linked to its proposal only afterwards. A new proposal takes a new signature.
- **Taken back is a person's to file again.** An API key, MCP and the autopilot are refused; a person files it.
- **No is closed for agents.** Filing needs `ready`, and only `reopen` leaves the closed state.
- **A copy is still a copy.** The checks compare a new invoice with a bill somebody said no to as with an open one, so a
  second copy is a `duplicate`, a near copy waits for a person, and another supplier's copy is held. The one exception is
  the same number with another total: a corrected invoice. A person looks at that one (`rejected_before`).
- **Nothing is set free.** An ordinary rejection ends the holds on other suppliers' invoices, so it takes an owner's
  passkey. This does not end them: they stand until an owner releases them, as today.
- **Open it again:** `POST /v1/engine/invoices/{id}/reopen`, the CFO or an owner, session only. Only a bill whose
  latest mark is `ap.said_no`: never one an owner rejected with a passkey, or one closed by a negotiation or a reset. The
  transaction sets `needs_review` with the finding `reopened`, which only a finished check takes away and nobody can clear;
  the checks then run again and it lands where they put it. When they could not (the document does not open, the process
  stopped), the page says it is not checked yet, the engine's alarm tries again, and a person can ask again. It files nothing.
- **It is not a signed rejection.** A supplier is confirmed as fraud only over a rejection somebody signed.

## Races

The engine does one action at a time, and each decision is one immediate transaction that asks for
`PENDING_APPROVAL`. So exactly one wins:

- signature first: the withdraw is refused and told to cancel;
- withdraw first: the signature is refused, stored as no approval, and the signer is told who withdrew it and when;
- first signature of two, then withdraw: refused;
- two withdraws: the second is told it was done already;
- filing and withdrawing: filing holds the queue until the bill is linked to its proposal. When the process stopped in
  between, a withdraw finds the bill by the supplier, number, total and currency in the terms, never one held as a copy; where
  there is none, or more than one, it closes none and the record says so.

## What the record sees

- `proposal.withdrawn` (actor `human`): `as`, `by` (user id), `how`, `reason`, `terms_sha256`, the bills, the batch.
  Each line of a batch has its own row. On the bill: `ap.status`, and `ap.said_no` or `ap.taken_back`; later `ap.reopened`.
- All in the hash chain, in the transaction of the change itself. The latest of the three bill rows says how it stands.
- The reason: at most 300 characters, control characters out, shown as text. It is kept in `proposal.withdrawn` alone: not
  in the event feed, an alert, a finding, a precedent or anything a model is given.
- Reports, the register, Ask Purser and the payment's page say "a person said no on ..." or "taken back on ...", never
  "refused by a check" and never "rejected with a signature".
- The books: the accrual of a bill said no to is reversed, as for a rejection, and booked again if it is reopened.

## Every caller

| Caller | Change |
| --- | --- |
| Portal: pay one, pay several, from the own bank | Passes the session's user id as the filer |
| An AI's ask the CFO files | The CFO is the filer; still never paid alone |
| MCP, API key | No filer, no route to withdraw, and no filing of a bill that was taken back |
| Autopilot (runner) | Skips a bill that was taken back |
| Platform freeze | A withdraw goes through, as a stop does; opening again does not |
| Negotiation, sandbox reset, expiry, cancel, rejection by passkey | Unchanged |

## Known limits

- After a take back the bill is ready. The CFO can say no once it is filed again; there is no button for a ready bill.
- After a first signature of two, the way out is that the second person does not sign; the bill is then ready again.
- An outside bookkeeping sink gets each event of a bill once, so after no and open again its accrual may not be sent twice.
  Purser's own ledger does book it again.
