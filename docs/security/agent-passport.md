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

## Delegation with attenuation (20 December 2026)

An agent that holds a passport may cut a **sub-passport** for a sub-agent (`src/agentpass/delegation.ts`,
`test/agentpass-delegation.test.ts`, `test/cloud-agentpass-delegation.test.ts`). It is only ever narrower:

- a lower or equal limit per payment, per day and per month, in the same currency;
- a subset of the parent's payees and categories, where the parent names them (absent means "any", so a child of a
  parent that names them must name a subset);
- a start no earlier and an end no later than the parent's;
- a subset of the parent's action scopes (absent means "none": a child of a parent without scopes has none).

The parent agent signs it with its own key (context `purser.agent-delegation/v1`); it names the parent's SHA-256, the
CFO's passport at the top, its depth and the parent agent's key id. `verifyChain` checks every link: its place, its
parent's hash, that its signer is the parent's agent key, the signature, each field against its parent (a widened field
is refused by name, `widened`), its window, and its status. At most three links below the CFO's passport (`too_deep`).

In Purser Cloud a chain is registered first (`POST /v1/agents/delegations`, public: the signatures are the proof; at
most 50 under one passport, counted inside the inserting transaction so concurrent registrations cannot pass it), kept in
`agent_delegations`. A sub-agent's spend is `POST /v1/agents/spend-check` with
`chain`:

- the request names the last link and is signed by that sub-agent's key;
- the last link's mandate is the one applied (it is the narrowest);
- the reservation counts the amount against **every** link's day and month, the CFO's passport included, in one D1
  transaction (`TenantDb.reserveAgentChain`). One link over its limit refuses all of it, so a sub-agent never spends
  beyond its parent, its parent's other sub-agents or the passport's own agent;
- the same transaction refuses the spend unless the passport and every link are registered and unrevoked when it
  commits;
- over a limit the answer is `needs_cfo`, and the ask goes to the CFO with the passport's hash: two people sign the exact
  request with their passkeys, as for the passport's own agent. Its nonce is then reserved under the last link.

Refused: a widened field, a broken link, a link signed by another agent, an unregistered link (`not_registered`), a
revoked link or passport above it (`revoked`), an expired link, one changed cent after the parent signed, another
company's chain (404). An owner or the CFO revokes a link (`POST /v1/agents/delegations/{sha256}/revoke`); revoking a
link or the passport refuses everything below it.

## Action scopes: permissions that are not money

A passport and a sub-passport may carry named action scopes, `verb:object` in lowercase: `read:invoices`,
`propose:payment`. `POST /v1/agents/permission-check` (public) answers whether an agent holds one, from a request the
agent signs (`purser.agent-action/v1`) for exactly the action the receiver is about to allow.

**No scope ever approves a payment.** A scope's verb must be on an allow-list (`read`, `list`, `view`, `search`,
`propose`, `draft`, `prepare`, `annotate`, `comment`, `classify`, `tag`, `match`, `reconcile`, `summarize`, `notify`,
`ask`: `SCOPE_VERBS` in `src/agentpass/passportCore.ts`). Its object is split on `_`, `.` and `-`; the tokens that
only name money are taken out whole (`payment`, `payments`, `payee`, `payees`, `payable`, `payables`: `MONEY_NOUNS`);
the rest, joined with no separator, may not contain a stem that approves or moves money anywhere (so `view:w.i.r.e`,
`read:p_a_y` and `read:trapaymentnsfer` are refused too), even inside one word (`approv`, `pay`, `wire`, `transfer`, `fund`, `move` and the
others in `MONEY_WORDS`). So `approve_payment:invoices`, `approves:payment`, `pay-out:supplier`, `payments:approve`,
`wire:funds`, `remit:payment`, `disburse:funds`, `move:money`, `propose:paymentapproval`, `notify:wiretransfer` and
`read:pay1` are all refused, while `read:invoices`, `propose:payment` and `read:payees` pass. (A first version checked
only a deny-list of the word before `:`; a second split the object on `_ . -` only. Both let some through.) The match
is conservative: an object such as `read:assignments` (it contains `sign`) is refused too.
The draft refuses such a scope, and so does the passport's schema. `checkSpend` never reads a scope, and every answer says `approves_payment: false`. A passport with
`propose:payment` still gets `needs_cfo` over its limit. Nothing is reserved for an action: a receiver that must see a
request once keeps its `request_sha256`. The emergency stop refuses permission checks too.

## A W3C Verifiable Credential and a status list

`GET /v1/agents/vc?company=&passport_sha256=` gives a passport as a **VC Data Model 2.0** credential
(`src/agentpass/vc.ts`, `test/agentpass-vc.test.ts`):

- the passport body, exactly as signed, is `credentialSubject.passport`;
- the company's composite signature is the `proof`, a `DataIntegrityProof`;
- the CFO's passkey assertion is the `evidence`;
- `credentialStatus` is a `BitstringStatusListEntry` in the company's list, with `purserEntrySignature`: the company's
  signed statement (context `purser.agent-status-entry/v1`) that this passport's status sits at exactly this list and
  index. The VC's proof does not cover `credentialStatus`, so without that statement a revoked agent could move its
  entry to a bit that is never set, or drop it. `verifyPassportVc` refuses a credential with no status entry
  (`no_status`) or one whose entry the company did not sign for this passport (`status_unsigned`, `status_other`), and
  `revokedInList` checks the statement before it reads the bit. Both require the credential the entry must be for
  (`expect`: its SHA-256 and kind, `passport` or `delegation`); an entry for any other credential is `status_other`, so a
  revoked sub-passport cannot present its root passport's live entry. A sub-passport's signed entry is in its
  registration answer (`status_entry`), and only for a link actually registered under that passport: its index is
  drawn before it is inserted, and a full list refuses the registration (`status_list_full`, 503). The cap of 50 is
  checked before any index is drawn, and the indexes drawn for links a refused or rolled-back registration did not
  insert are removed again, so refused registrations cannot fill the list. The verifier page
  checks a credential's entry the same way, so a moved or forged entry is shown as not valid.

What this is not, honestly:

- The proof's cryptosuite, `purser-ed25519-mldsa65-2026`, is Purser's own name. It is **not** a registered W3C Data
  Integrity cryptosuite. No registered suite signs ML-DSA-65 yet. The Ed25519 leg signs Purser's context-prefixed
  canonical body, not `eddsa-jcs-2022`'s transform. A generic VC verifier will not verify it; `verifyPassportVc` does.
- The proof covers `credentialSubject.passport` only. Every other field is a copy, and `passportFromVc` refuses a
  credential whose copy differs from the signed body (`vc_mismatch`).
- It is JSON with only the VC 2.0 context (other terms fall under its issuer-dependent vocabulary). It is not an SD-JWT
  VC, and it has no `did:` identifiers: the issuer is the company's trust address on Purser.

`GET /v1/agents/status-list?company=` is the company's **Bitstring Status List**: a `BitstringStatusListCredential`,
GZIP and base64url multibase, 131,072 bits (the spec's minimum). Bit i is set when the passport or sub-passport with
status index i is revoked, itself or by a passport above it. The company signs it (context
`purser.agent-status-list/v1`, the same unregistered suite), and it is valid for ten minutes, so a stale list cannot be
replayed for long. A passport's index is given the first time its credential is asked for; a sub-passport's when it is
registered (`agent_status_entries`, never moved). Indexes are drawn at random among the free ones, so the list says
nothing about how many credentials a company has. The list is limited to 60 reads a minute per caller. A list too large to build in one read is refused (503), never shown
with a bit missing. `revokedInList` checks a credential's entry against the list.

### A sub-passport as a credential

`GET /v1/agents/vc?company=&passport_sha256=` with a registered sub-passport's SHA-256 gives that sub-passport as its
own VC 2.0 credential (`subPassportVc`, `verifySubPassportVc`; `test/cloud-agentpass-chain-views.test.ts`):

- the sub-passport body, exactly as signed, is `credentialSubject.subPassport`;
- the parent agent's composite signature (context `purser.agent-delegation/v1`) is the `proof`; the issuer is that
  agent's key (`urn:purser:agent-key:<key id>`), not the company, which did not sign the sub-passport;
- the links between the CFO's passport and this one are the `evidence` (`PurserDelegationChain`), so a verifier that
  holds the CFO's passport checks the whole chain with `verifyChain`;
- `credentialStatus` follows the same rules as a passport's: the company's signed entry for exactly this sub-passport,
  kind `delegation` (`expect` is required). A credential with no entry is `no_status`; the root passport's live entry
  presented on a sub-passport, or a moved index, is `status_unsigned`.

The verifier page takes such a credential alone: its company is the one whose status list it names, the CFO's passport
is that company's own row, and the chain is the links it carries.

## A sub-agent's receipt and KYA card

A sub-agent's spend is reserved under its sub-passport. `GET /v1/agents/receipts` with that sub-passport's SHA-256
gives the receipt with the sub-agent as payer and `chain`: the CFO's passport (depth 0) and each link down to the
payer, by SHA-256 and agent id. `GET /v1/kya/{company}/{sha256}` with it gives the sub-agent's card: its own limits and
end, its status (revoked when it or a passport above it is, expired when a window has ended), its record (spends
reserved under it, those the CFO approved, asks the CFO rejected for it) and the same `chain`. The chain is part of what
the company signs (`ChainView` in `src/agentpass/passportCore.ts`), so it cannot be added, dropped or reordered: a
receipt or card whose chain does not end at its own payer or passport is refused.

## The console's chains

`#/passports` shows each passport's sub-passports as a tree (`cloud/src/consoleDelegations.ts`, from
`GET /v1/agents/delegations`): the sub-agent, each link's limits (per payment, day, month), its window and action scopes,
and its status, live, revoked or expired. An owner or the CFO revokes a live sub-passport there
(`POST /v1/agents/delegations/{sha256}/revoke`, which refuses a key and every other role). Every value is written as
text, inside the console's one script under its nonce CSP. A sub-passport is cut by the parent agent with its own key,
never in the console.

## A2A skills for delegation

`POST /v1/agents/a2a` (message/send) also answers `agent_permission_check` (as `POST /v1/agents/permission-check`),
`agent_verify` (as `POST /v1/agents/verify`, nothing stored) and `agent_status_list` (as
`GET /v1/agents/status-list`), and `agent_spend_check` takes a sub-agent's `chain`. Each is the same function as its
route, on the agent card (`cloud/src/discovery.ts`); none approves a payment.

## The verifier page

`GET /v1/agents/verify` is a public page in Purser Cloud, with no sign-in. Paste a passport or its credential (and a
chain) and it shows:

- who authorized it (the company and the CFO);
- what it may do (limits, payees, categories, action scopes);
- when it ends;
- the chain's links and their status;
- whether it is valid, revoked, expired or not valid, with why.

`POST /v1/agents/verify` parses the input with zod and checks it against the company's published keys and its own rows.
A credential names its company; a raw passport needs the company's address. A credential issued by another site is
refused. Nothing pasted is stored; only a per-address rate counter is written. The page draws every value with
`textContent` under its own nonce CSP.

## Not built yet

- A registered Data Integrity cryptosuite (or an SD-JWT VC) and `did:web` documents for the issuer.
- The root passport's KYA record counts its own agent's spends only; its sub-agents' are on their own cards.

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
