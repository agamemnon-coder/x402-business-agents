# Agent passports, agent-to-agent receipts and Know Your Agent

AI agents will spend a company's money on software, on suppliers, and on other companies' agents. Whoever an agent
pays needs three answers before it accepts:

- who owns this agent;
- what it may spend;
- who said so.

Purser answers them with three signed documents (`src/agentpass/passport.ts`, `test/agent-passport.test.ts`).
Test money only. The library is offline and tested; the Purser Cloud routes that issue passports, revoke them,
publish the keys and count spend are the next step (see the end of this page).

## Trust comes from Purser, never from the document

A verifier is given two things from a source it trusts, Purser's published keys for that company:

- the company's composite keys (Ed25519 + ML-DSA-65; the current one, and the previous one during a rotation);
- the company's CFO passkeys that are enrolled and active now.

A passport, receipt or KYA card signed by any other key is refused. So is a passport naming a passkey the company
did not enrol, or one it revoked (`company_not_trusted`, `cfo_not_trusted`). With nothing trusted given, everything
is refused (`no_company_trust`, `no_cfo_trust`). A self-made company key and a self-made passkey prove nothing.

## The passport: the CFO's spending authority, carried by the agent

A passport says what one agent may spend:

- per payment, per day and per month, in integer cents, in one currency;
- from when until when (instants to the millisecond, compared as numbers);
- optionally only to listed payees (by SHA-256 of the payee id) or in listed categories.

It carries the agent's own hybrid key (Ed25519 + ML-DSA-65). It names the CFO passkey that signed it and where the
agent asks when a payment is over a limit.

It is signed twice:

1. **By the company's composite key**, under `purser.agent-passport/v1`.
2. **By the CFO's passkey**, over the passport's SHA-256, under the passport's own tag:
   `SHA-256("purser/agent-passport/v1" ‖ hash)`. This is never the approval tag `purser/approve/v1`. A passport
   signature is therefore never a payment approval, and an approval is never a passport. Both directions are tested.

Each of these is refused:

- one changed cent;
- a downgrade (an ML-DSA half missing);
- the CFO's signature over another passport;
- a passport not yet valid, or expired (also a millisecond after);
- a revoked passport, or a revocation list that cannot be read (fail closed);
- an invalid clock;
- an unreadable passport or WebAuthn response (zod first).

## A spend request: within, or ask the CFO

The agent signs a request with its own key (`purser.agent-spend/v1`). Purser Cloud never derives an agent's key: the
agent holds it. The request names the passport hash, the payee, the amount, a fresh nonce and the time.

The receiver calls `checkSpend` with:

- what it is about to charge (payee, amount, currency): a request for anything else is refused (`not_this_charge`);
- Purser's spend counter (`reserve`): one atomic step, per passport, across every receiver. It records the nonce and
  adds the amount to the day and the month only if both stay within their limits, or does nothing. A receiver's own
  count would let an agent spend the day's limit at each receiver; a separate read-then-claim would let two
  concurrent requests each see room. A second use of a nonce is refused (`replayed`). A counter that throws or answers
  nonsense is refused (`counter_unavailable`). The counter is asked last, so a request refused earlier never uses room.
- the request time must be within the window (at most 15 minutes, either side). A counter keeps each nonce at least
  twice that window.

The answer is `ok: true` only when everything holds, with the checked charge (payee, amount, currency, nonce, request
hash) and what is left today and this month. An amount equal to a limit is within it.

Over a limit (one payment, the day, the month), the answer is **`ok: false`, `needs_cfo`**, with where to ask. The CFO
signs the exact terms with Face ID, through Purser's own approval (`purser/approve/v1`) and execution guard. A passport
never grants anything above itself.

The phone cannot be made to sign a passport in place of an approval. Its one raw signature, the `owners_execute` on-chain
digest, is no longer taken from the server: the phone works out the account's EIP-712 Execute digest itself from the
calls, nonce and deadline it shows (`ownersExecuteDigest` in `src/approve/client.ts`, Keccak-256 and the ABI with no
imports, tested against viem and `src/metal/`) and refuses to sign any other bytes, such as a passport challenge or an
approval challenge for other terms. The CFO issues passports in the browser, where Purser Cloud shows the body signed.

Still trusted: Purser Cloud itself. Its console signs the challenge its server sends, and the same Cloud publishes the
company keys and CFO passkeys a verifier trusts, so a full compromise of Purser Cloud could mint passports. When issuing
is built, the console page works out `passportChallenge` from the body it shows, as the phone does for its digest.

With the approval challenge `v1` taken off the crypto-agility list (`PURSER_CRYPTO_DISABLE=challenge-version:v1`), every
passport is refused too (`challenge_off`).

## OpenAI and Stripe's Agentic Commerce Protocol

`acpSpend` (`src/agentpass/interop.ts`) checks, reserves and builds the Delegate Payment allowance in one step:
`one_time`, `max_amount` in minor units, lowercase currency, the checkout session and merchant, and when it expires.
The agent's signed request names the checkout session, so one reservation gives one allowance for one session. It never
takes an answer handed in, so none can be reused or forged. It refuses:

- a checkout session it cannot read (zod first);
- a request not signed for this session, this merchant, this amount and currency (`not_this_charge`);
- the same request a second time (`replayed`);
- anything over the passport (`needs_cfo`, with where to ask).

The allowance ends at the passport's end or in 15 minutes, whichever is first.

## Agent-to-agent receipts

After a payment, the paying company signs a receipt (`purser.agent-receipt/v1`):

- the payer's passport and agent;
- the payee;
- the amount;
- the terms hash;
- the payout id;
- whether the passport or the CFO's passkey approved it.

It is checked against the paying company's published keys only.

## Receipts in Purser Cloud

After a spend is reserved, the receiver can fetch the paying company's signed receipt:
`GET /v1/agents/receipts?company=&passport_sha256=&request_sha256=`, or the A2A skill `agent_receipt`. It holds:

- the payer's passport and agent;
- the payee;
- the amount;
- the request's SHA-256, as the terms;
- the spend's id;
- who allowed it: `passport`, or `cfo_passkey` over an ask.

Check it with `verifyReceipt` against `GET /v1/agents/trust`. It says the spend was reserved within the company's
controls, not that a merchant was paid.

## Know Your Agent (KYA)

A KYA card, signed by the company (`purser.agent-kya/v1`), says:

- who owns the agent;
- the agent's key id;
- the passport's status, currency, per-payment limit and end date;
- the track record: payments, how many were within the passport, CFO-approved, refused, and disputes.

The passport hash is recomputed when the card is made. The card's owner key must be the key that signed it
(`owner_key`), and that key must be one the owner published.

## The owner's decision on limits

The CFO alone may grant an agent any limits in a passport, for at most 90 days. That was the owner's choice on 12 December 2026, recorded in [assurance.md](../assurance.md). The company's limit to pay alone, four eyes and the cancel window apply to payments, not to the passport. Within the passport an agent's spend needs no further signature.

These still hold:

- **Above the passport.** The CFO signs the exact request with the passkey, under Purser's approval tag.
- **The emergency stop and the alarm pause.** They hold every spend check, every new passport and every approval of an ask.
- **A revoked passport.** It is refused inside the same database transaction that would reserve the spend.

## Over the passport: an ask, a ping, Face ID

1. A spend over a limit answers `needs_cfo` with an ask, one per request, kept in `agent_spend_asks`.
2. The company's alert targets are told: WhatsApp, e-mail, ntfy on the phone, Slack, Teams. The message names the agent, the payee and the amount, with a link to the ask in Purser Cloud. It approves nothing.
3. The CFO signs SHA-256("purser/approve/v1" ‖ the request's SHA-256) with the passkey: exactly that request. A second, different person (an owner or another CFO) always signs the same request too: never weaker than four eyes or two people for an unusual amount. Two accounts under one name are one person. On Purser Cloud's console this is `#/passports`: the page works out the request's hash itself from the request the agent signed, and signs only that.
4. The agent sends the same request again, up to a day after it was made. It goes once (`cfo_approved`) and its nonce is reserved, so a second time is `replayed`. One cent different is another request and another ask. At most 20 asks wait per passport, and asks have their own alert budget, so they never silence the approval alerts for invoices.

## In Purser Cloud

`cloud/src/agentPassRoutes.ts`, the routes in [cloud.md](../cloud.md):

- **Issue.** The CFO, signed in, asks for a draft. The draft has the body, its hash and the passport challenge.
  - The draft answers the challenge; a console page that works it out from the body it shows is not built yet.
  - Purser Cloud checks the assertion against this CFO's own enrolled passkey, with the same WebAuthn verifier as
    sign-in (`worker/src/webauthn.ts`).
  - Then the company signs the passport and keeps it in the company's own rows (`agent_passports`).
  - A key, another role, another person's passkey, the approval challenge, one changed cent or a draft older than 15
    minutes is refused.
- **Revoke.** An owner or the CFO revokes a passport, for good.
- **Trust.** It is public: the company's agent keys and its CFO passkeys, for any verifier.
- **KYA.** It is public, by the passport's hash: the company's signed card.
- **Spend check.** It is public. The receiver sends the agent's signed request and what it charges.
  - The request is reserved on the one counter (`cloud/src/agentPass.ts`, one D1 transaction, Purser's clock).
  - The CFO's passkey signature was checked when the passport was issued, so here Purser Cloud reads the passport from
    the company's own rows and checks the company's signature again.
  - It also checks that the stored assertion is over exactly this passport's challenge, from this site, by a passkey
    still enrolled to an active CFO.
  - The Worker loads no passkey checker of its own (`src/agentpass/passportCore.ts`). A verifier outside Purser uses
    `src/agentpass/passport.ts`, which checks the assertion with `src/passkey/storedSignature.ts`.

## Next

- Purser Cloud routes:
  - the CFO issues a passport with Face ID, under the passport tag;
  - the CFO revokes a passport;
  - the published company keys and CFO passkeys for the agent contexts;
  - Purser's spend counter: one atomic D1 statement per reservation, on Purser's own clock (not the receiver's), with
    `checkSpend` made asynchronous for it and never a read-then-claim cache;
  - the public KYA lookup.
- An over-limit request becomes a proposal that notifies the CFO's phone.
- The pilot's pages: agents, their passports, their records.
