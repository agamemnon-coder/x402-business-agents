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

This holds for every public address about a company's agents, the card, the status list and the DID document below too:
a company that never gave an agent a passport answers 404, as one that does not exist.

## Know Your Agent (KYA)

A KYA card, signed by the company (`purser.agent-kya/v1`), says:

- who owns the agent;
- the agent's key id;
- the passport's status, currency, per-payment limit and end date;
- the track record: payments, how many were within the passport, CFO-approved, refused, and disputes.

The passport hash is recomputed when the card is made. The card's owner key must be the key that signed it
(`owner_key`), and that key must be one the owner published.

A card says how things stood when it was signed. Give `verifyKya` a clock when you rely on it now: past the passport's
end the card is refused (`expired`).

```ts
const card = await (await fetch(`${purser}/v1/kya/${company}/${passportSha256}`)).json();
const known = verifyKya(card, trust.company.agent_keys, { now: new Date() });
if (!known.ok || known.body.passport.status !== "active") return; // do not deal with this agent
```

## Who asks, and how an owner stops them

- A passport carries this company's name and the name of the CFO who signs it, as they are now. A body with another name
  is refused (`other_names`), also when the signature is right.
- A sub-agent's request over its limit shows the CFO the sub-agent's own name, then the main agent it works for. The
  names come from the company's register, not from the request. The agent's memo is shown as its own words, not checked.
- Names, payees, memos and checkout sessions with hidden characters (control, zero-width, direction-changing, and every
  filler or format character that is drawn as nothing) are refused at the draft, the passport, the sub-passport and the
  spend check (`hidden_characters`). One written form after a Chinese or Japanese character is allowed: names need it.
- At most 5 requests of one agent wait for the CFO, inside the 20 of its passport.
- Revoking a passport or a sub-passport closes its waiting requests (`revoked`): a signature on one is refused.

## The owner's decision on limits

The CFO alone may grant an agent any limits in a passport, for at most 90 days. That was the owner's choice on 12 December 2026, recorded in [assurance.md](../assurance.md). The company's limit to pay alone, four eyes and the cancel window apply to payments, not to the passport. Within the passport an agent's spend needs no further signature.

These still hold:

- **Above the passport.** The CFO signs the exact request with the passkey, under Purser's approval tag.
- **The emergency stop and the alarm pause.** They hold every spend check, every new passport and every approval of an ask.
- **A revoked passport.** It is refused inside the same database transaction that would reserve the spend.

## Over the passport: an ask, a ping, Face ID

1. A spend over a limit answers `needs_cfo` with an ask, one per request, kept in `agent_spend_asks`.
2. The company's alert targets are told: WhatsApp, e-mail, ntfy on the phone, Slack, Teams. The message names the agent, the payee and the amount, with a link to the ask in Purser Cloud. It approves nothing.
3. The CFO signs SHA-256("purser/approve/v1" ‖ the request's SHA-256) with the passkey: exactly that request. The CFO must hold an approval key past its cooling-off, and a sign-in passkey added after that key signs only 72 hours later (24 Dec 2026): a CFO account an owner has just made approves nothing. The same holds for issuing a passport. A second, different person (an owner or another CFO) always signs the same request too: never weaker than four eyes or two people for an unusual amount. Two accounts under one name are one person. On Purser Cloud's console this is `#/passports`: the page works out the request's hash itself from the request the agent signed, and signs only that. The first signer must still be a CFO of the company with access when the second person signs (checked in the same write). When their access ends, their role changes or they lose the passkey before that, the ask waits for a first signature again (`first_lapsed`).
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
- the `issuer` is the company's DID, `did:web:<host>:companies:<company>` (see "Standard proofs and the company's DID"
  below);
- the `proof` is a proof set of two `DataIntegrityProof`s: the company's composite signature first (Purser's proof,
  required by Purser's verifier), then a standard W3C `eddsa-jcs-2022` proof over the whole credential;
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

- Purser's proof's cryptosuite, `purser-ed25519-mldsa65-2026`, is Purser's own name. It is **not** a registered W3C
  Data Integrity cryptosuite. No registered suite signs ML-DSA-65 yet. Its Ed25519 leg signs Purser's context-prefixed
  canonical body, not `eddsa-jcs-2022`'s transform. A generic VC verifier will not verify it; `verifyPassportVc` does.
  The standard `eddsa-jcs-2022` proof beside it is what a generic verifier checks, and it is classical (Ed25519) only:
  the post-quantum half is in Purser's proof.
- Purser's proof covers `credentialSubject.passport` only. Every other field is a copy, and `passportFromVc` refuses a
  credential whose copy differs from the signed body (`vc_mismatch`). The standard proof covers every field.
- It is JSON with only the VC 2.0 context (other terms fall under its issuer-dependent vocabulary). It is not an SD-JWT
  VC. The issuer is a `did:web` DID; the agents' own keys are still `urn:purser:agent-key:<key id>`, not DIDs.

`GET /v1/agents/status-list?company=` is the company's **Bitstring Status List**: a `BitstringStatusListCredential`,
GZIP and base64url multibase, 131,072 bits (the spec's minimum). Bit i is set when the passport or sub-passport with
status index i is revoked, itself or by a passport above it. The company issues it (its DID) and signs it twice: Purser's
proof (context `purser.agent-status-list/v1`, the same unregistered suite) and the standard `eddsa-jcs-2022` proof. It
is valid for ten minutes, so a stale list cannot be
replayed for long. A passport's index is given the first time its credential is asked for; a sub-passport's when it is
registered (`agent_status_entries`, never moved). Indexes are drawn at random among the free ones, so the list says
nothing about how many credentials a company has. The list is limited to 60 reads a minute per caller. A list too large to build in one read is refused (503), never shown
with a bit missing. `revokedInList` checks a credential's entry against the list.

### A sub-passport as a credential

`GET /v1/agents/vc?company=&passport_sha256=` with a registered sub-passport's SHA-256 gives that sub-passport as its
own VC 2.0 credential (`subPassportVc`, `verifySubPassportVc`; `test/cloud-agentpass-chain-views.test.ts`):

- the sub-passport body, exactly as signed, is `credentialSubject.subPassport`;
- the parent agent's composite signature (context `purser.agent-delegation/v1`) is Purser's proof, the first of the
  proof set, and the parent agent is `credentialSubject.delegatedBy` (`urn:purser:agent-key:<key id>` and its agent id,
  each checked against the signed body). The `issuer` is the company's DID: Purser gives this credential only for a
  sub-passport registered under one of the company's CFO passports, after checking every link, and the company's
  standard `eddsa-jcs-2022` proof is the second of the set. What the sub-agent may do is still granted by the parent
  agent's signature, never wider than the passport above it; the company's proof says the credential, as a whole, is
  the one it gave. (Until 20 Dec 2026 the issuer was the parent agent's key; an off-the-shelf verifier cannot resolve
  that, so the issuer is the company now.) A standard verifier therefore sees the company vouching for names and ids
  the parent agent chose (the sub-agent's name, id and delegation id): Purser checks that the limits, payees,
  categories, scopes and window are no wider than the passport above, not what those names say. The issuer's name is
  the company's name as the CFO's passport signed it (so a renamed company's credentials keep verifying), and
  `verifySubPassportVc` refuses any other (`vc_mismatch`);
- the links between the CFO's passport and this one are the `evidence` (`PurserDelegationChain`), so a verifier that
  holds the CFO's passport checks the whole chain with `verifyChain`;
- `credentialStatus` follows the same rules as a passport's: the company's signed entry for exactly this sub-passport,
  kind `delegation` (`expect` is required). A credential with no entry is `no_status`; the root passport's live entry
  presented on a sub-passport, or a moved index, is `status_unsigned`.

The verifier page takes such a credential alone: its company is the one whose status list it names (and whose DID
issued it), the CFO's passport is that company's own row, and the chain is the links it carries.

## Standard proofs and the company's DID (20 December 2026)

Purser's own proof stays, and Purser's verifiers still require it. Beside it, each of the three credentials (a
passport's, a sub-passport's and the status list) carries a **W3C Data Integrity `eddsa-jcs-2022`** proof
(`src/crypto/dataIntegrity.ts`, `withStandardProof` and `checkStandardProof` in `src/agentpass/vc.ts`;
`test/agentpass-standard-proof.test.ts`, `test/cloud-agent-did.test.ts`), so an off-the-shelf Verifiable Credential
verifier can check the Ed25519 part:

- the transform is RFC 8785 (JCS) of the credential without its proofs; the proof configuration (the proof's options
  without `proofValue`, carrying the credential's `@context`) is JCS too; the signed bytes are SHA-256(configuration) ‖
  SHA-256(credential), 64 bytes; `proofValue` is multibase base58-btc (`z`). The implementation is checked against the
  spec's own published vector (Appendix B.3: its hashes and its signature, with its public key only);
- the key is the **Ed25519 half of the company's existing composite agent key**: no new secret
  (`CompositeSigner.signDataIntegrity`);
- domain separation: every composite signature's Ed25519 input is `purser.<kind>/v1`, a newline and the message, and
  the signer refuses to make a Data Integrity signature over anything but 64 bytes, or over bytes that begin
  `purser.`. The two sets of signed messages are disjoint by construction, so a proof's signature is never valid as
  the other's; the tests move each signature into the other proof and see it refused;
- the proof names `<issuer DID>#<key id>-ed25519`. Purser's verifiers accept it only for one of the company's
  published keys under the credential's own issuer (`standard_not_trusted` otherwise) and refuse a credential whose
  standard proof does not verify (`standard_bad_signature`), even where Purser's proof passes: a field outside the
  passport (the evidence's text, the status entry) changed after the company signed it. A credential with Purser's
  proof alone still verifies, its standard proof reported `absent`: a holder can drop the standard proof, and then
  Purser's proof (over the passport) alone decides, so a field outside the passport is only as good as the standard
  proof that comes with it. A proof set must be Purser's proof first, then the standard one; anything else, the
  standard proof alone included, is `vc_malformed` (`malformed` for the status list).

**The company's DID.** `did:web:<host>:companies:<company>` (a port in the host written `%3A`), which did:web resolves
to `https://<host>/companies/<company>/did.json`. Purser Cloud serves it there (`GET /companies/{company}/did.json`,
`src/agentpass/did.ts`): no sign-in, the company found by its address alone, public keys only, `cache-control: public,
max-age=300`, readable from any origin, at most 60 a minute per caller as the status list is. It lists both halves of
each of the company's agent keys (the current one, and during a key rotation the previous one):

- the Ed25519 half as a `Multikey` (`publicKeyMultibase`, `z6Mk...`), `#<key id>-ed25519`, under `assertionMethod`:
  the key the standard proofs name;
- the ML-DSA-65 half (FIPS 204) as a `JsonWebKey` of `kty` `AKP`, `alg` `ML-DSA-65`, `#<key id>-ml-dsa-65`. It is
  **not** under `assertionMethod`: no registered Data Integrity cryptosuite verifies with it yet;
- the composite of the two, `#<key id>`, the method Purser's own proof names, so every company proof's
  `verificationMethod` resolves in the document. Its type, `PurserCompositeKey2026`, is Purser's own (defined in the
  document's inline `@context`, `compositeOf` naming the two halves); it carries no key material and is neither a
  Multikey nor a JWK, so no standard verifier takes it for an Ed25519 key. It is under `assertionMethod` because the
  company does assert with it: a verifier that checks every proof of a set dereferences it, finds the purpose right,
  and stops at a cryptosuite it does not implement, never mis-verifying it. (A sub-passport credential's first proof
  names its parent agent's key, `urn:purser:agent-key:`, not the company's DID.)

The verifier page (`POST /v1/agents/verify`) checks both proofs of a credential and answers `proofs`: each
cryptosuite, `passed`, `failed` or `absent`. A credential whose issuer is not the DID of the company it names, or whose
standard proof is another company's or another document's, is shown as not valid.

None of this approves a payment: a credential, a proof or a DID says who authorized an agent and within what. Above a
passport, the CFO still signs the exact terms with a passkey.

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
route, on the agent card (`cloud/src/discovery.ts`) and on the site's card and `/for-agents` page
(`src/redesign/forAgents.ts`, with every A2A skill); none approves a payment.

## The verifier page

`GET /v1/agents/verify` is a public page in Purser Cloud, with no sign-in. Paste a passport or its credential (and a
chain) and it shows:

- who authorized it (the company and the CFO);
- what it may do (limits, payees, categories, action scopes);
- when it ends;
- the chain's links and their status;
- whether it is valid, revoked, expired or not valid, with why;
- for a credential, each proof and whether it passed: Purser's (Ed25519 + ML-DSA-65) and the standard
  `eddsa-jcs-2022` one (passed, failed or not included).

`POST /v1/agents/verify` parses the input with zod and checks it against the company's published keys and its own rows.
A credential names its company; a raw passport needs the company's address. A credential issued by another site is
refused. Nothing pasted is stored; only a per-address rate counter is written. The page draws every value with
`textContent` under its own nonce CSP.

## Not built yet

- A registered Data Integrity cryptosuite for the post-quantum half (none exists for ML-DSA-65 yet), and an SD-JWT VC.
  The registered `eddsa-jcs-2022` proof and the company's `did:web` document are built (20 Dec 2026, above).
- `did:` identifiers for the agents themselves (their keys are `urn:purser:agent-key:` names).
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
