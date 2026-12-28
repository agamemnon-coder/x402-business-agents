# Dispute evidence for agent payments

**One signed JSON pack per agent payment or agent card purchase that a merchant, an acquirer or an issuer can check
offline: who authorised it, what the agent did, what code checked, and a commitment to what the agent was asked that only
the company can open.** Test money only: the Airwallex sandbox, a simulated bank, the in-memory card issuer.

```bash
npm run dispute-evidence -- P-0001            # or the invoice (AP-…), the transfer, or a card transaction id
npm run dispute-evidence -- P-0001 --reveal   # the company's owner only: adds the prompt and its salt
npm run verify-evidence -- purser-evidence-P-0001.json --trust <the company's audit public key>
```

In Purser Cloud the pack is `GET /v1/payments/{id}/evidence` (a read key or any person of the company; another company's
payment answers 404), and the reveal is `POST /v1/payments/{id}/evidence/reveal` (a signed-in owner after a fresh passkey
assertion, never a key or another role; every owner is told). The code is `src/evidence/` (`disputePack.ts` builds and
reveals, `verify.ts` checks, `intent.ts` commits); the tests are `test/dispute-evidence.test.ts` and
`test/cloud-dispute-evidence.test.ts`.

## The problem it is for

How disputes are handled turns on proof: a dispute is answered with evidence, and a disputed agent payment has little of it.
When an agent pays, three parties lack the same thing. The merchant carries the dispute and has no proof the account
holder meant it. The issuer cannot see that the person behind the agent authorised the amount. And the AI company will
not hand over the conversation, nor should the company: prompts hold supplier names, accounts and internal reasoning.
The pack gives each what it needs without the conversation: the authorisation is signed over the exact terms, the
checks are listed with their verdicts, and the intent is a salted commitment the company can open later, to one party,
when it chooses.

## What the pack holds (`purser.dispute-evidence/v1`)

| Field | What | From |
| --- | --- | --- |
| `body.mandate` | Above the limit: the exact terms, their `terms_sha256`, the challenge and each WebAuthn assertion the CFO's passkey made over SHA-256("purser/approve/v1" ‖ terms_sha256). Within the limit: the terms and the limit the CFO's policy let the agent pay alone, with its `proposal.within_limit` row. A card purchase: the card's per-purchase and monthly limits in the policy version it was allowed under. Otherwise `none`, with the reason | `proposals`, `approvals`, `passkey_assertions`, `policy_versions`, `card_transactions`, `cards` |
| `body.payment` | What the agent did: the payee or merchant, the account or card by its last four only, the amount as a two-decimal string, the currency, when, the rail, the request id and the rail's own id, the status | the terms, `transfers`, `card_transactions` |
| `body.checks` | Every audit row of this payment: its sequence, time, actor, event, verdict and row hash. The verdict is a code only (the outcome, decision or status its payload states, one token that redaction leaves unchanged); a row whose decision is free text (a reason, a model's words) says `recorded` | `audit_log` |
| `body.intent` | Each agent run behind the payment: its run id, the agent, and SHA-256("purser/intent/v1" ‖ salt ‖ prompt as sent), with the `agent.run` row that carries it | `agent.run` rows (`src/agents/loop.ts`) |
| `body.audit` | The chain position (the payment's last row), the chain's head when the pack was made, and the latest signed checkpoint | `audit_log`, the checkpoint store |
| `body.signer`, `signature`, `pq_signature` | The company's audit checkpoint key: Ed25519 over "purser.dispute-evidence/v1" ‖ 0x00 ‖ the body's canonical JSON (RFC 8785), so no other record the key signs passes as a pack, and ML-DSA beside it over the canonical JSON under the FIPS 204 context `purser.dispute-evidence/v1` | `PURSER_CHECKPOINT_KEY_FILE`; in Purser Cloud the company's key from the Worker secret |
| `reveal` (only after a reveal) | Per run: the salt and the prompt exactly as sent to the model (already redacted and minimised) | sealed beside the chain (`audit_blobs`) |

What it never holds without a reveal: the prompt, its salt, a model's words, a secret, an account number beyond the last
four the ledger keeps. The test holds a prompt with a phrase, a full IBAN and a key-shaped string to that.

No pack is made for a payment whose signed terms hold an unsalted hash of the payee's account (a bank file payment's
`creditor.iban_sha256`, with its last four and BIC beside it): about a million candidates would recover the full IBAN,
and the terms must be carried whole for their hash to be checked. Those payments are refused (409 in Purser Cloud) until
their terms carry a keyed commitment instead.

No pack is made either when the approval on record does not stand, by the check the execution guard makes. Tested: an
approval whose passkey was written straight into the ledger's file, one with no signature or no limit's record behind it,
one paid within a limit whose own signature is gone, and one paid within an old signed limit that was written into the log
a second time. The same check refuses an approval whose key was revoked before the payment began; that is not tested on a
pack. The answer names the reason (exit 1, 409 in Purser Cloud; tested). A payment that has begun is judged by the rules
at its approval, not by today's, as [its dossier](dossier.md#by-which-rules-a-paid-payment-is-judged) is (tested there).

A signature by a passkey the enrolment did not seal, written beside the CFO's genuine one, is not listed (tested). That
holds where the runner's seal key is. In Purser Cloud sealing is off, because only the engine's own code writes a
company's ledger there; the company's key log, where it is on, says which keys count.

And no pack is made, of a payment or of a card purchase, while the ledger does not match its own latest signed checkpoint
(tested). The limit of a payment code approved alone, and who set it (`source`), are read from the ledger's record of
that limit, not from the words in the payment's own row, so a limit nobody signed is never called signed (tested).

Make it where the runner runs (`npm run relay`), or with the runner's keys, as [the dossier](dossier.md): the command loads
the runner's enrolment seal key, and without it, with a passkey in the ledger, it makes no pack of a payment and no key of
its own. A card purchase rests on the card's limit, not on a passkey, so its pack needs no seal key.

In Purser Cloud every owner is told of a reveal (`evidence.revealed`) before it is answered; when the owners cannot be
told, nothing is revealed (503).

## Selective disclosure of intent

Each agent run draws a fresh 32-byte salt and puts SHA-256("purser/intent/v1" ‖ salt ‖ prompt as sent) on the audit chain
in its `agent.run` row. The prompt is what `sentPromptOf` returns (`src/agents/loop.ts`): redacted and minimised, the
exact first turn the model received. The salt is sealed beside the chain with the prompt (AES-256-GCM, `audit_blobs`,
`docs/privacy/crypto-shredding.md`), so the commitment says nothing on its own and cannot be brute-forced from a guess.
To reveal, the owner hands over the salt and the prompt; the verifier recomputes the commitment and compares it with
the one the company signed. Erasing the run's blobs (a person's erasure request) makes a reveal impossible and leaves
the commitment, and so the pack, valid. Runs recorded before 10 December 2026 carry no commitment; their packs say none.

## Which fields answer which dispute question

| Question | Pack fields | What they show | What they do not |
| --- | --- | --- | --- |
| Was it authorised? | `mandate` (the passkey assertions over `terms_sha256`, or the policy limit), `checks` (`proposal.approved` or `proposal.within_limit`) | The holder of the enrolled passkey signed these exact terms with user verification; or the amount is within a limit the pack names | Who holds the passkey; that the limit itself was signed (the `source` field says where it came from; the company's audit pack carries the policy change's signature) |
| Did the account holder intend this purchase? | `intent` (commitment), `reveal` when the owner gives it, `payment` | What the agent was asked, exactly as sent, if the company reveals it; that the paid amount, payee and currency are the signed terms' | Anything without the reveal; whether the instruction was wise |
| Which agent did it? | `payment.agent`, `intent[].agent` and `run_id`, the actors in `checks` | The agent's name in the company's ledger and the run's id, tied by row hashes to the chain | A cryptographic agent identity in the pack itself (see Visa TAP below) |
| Was it changed afterwards? | `signature`, `terms hash`, `checks[].row_hash`, `audit` | One cent, one verdict or one row hash changed breaks the signature; changed terms break the terms hash | That the rows are still in the company's whole chain: run `npm run verify-audit` on its ledger or export |

## What card networks accept today

No card network has adopted this format, and nothing here says one accepts it as compelling evidence. It is a proposed
format: a merchant can attach it to a representment and an issuer can read it, but whether it counts is the network's
and the issuer's rule, not ours. The signature is the company's own key: a reader must pin that key from a source they
trust (`--trust`), and an unpinned pack is reported NOT VALID. The pack is evidence the company signs about itself; the
signed checkpoint it names and an outside witness are what make the chain hard to rewrite later.

## How it maps to agent payment protocols in this repository

- **AP2** (Google's Agent Payments Protocol, `src/ap2/mandates.ts`, `docs/security/agent-attestation.md`): AP2's
  `checkout_hash` is the same 32 bytes as the pack's `mandate.terms_sha256`; AP2's `user_authorizations` is the CFO's
  passkey assertion the pack carries in `mandate.assertions`; the payment mandate's payee, amount and instrument are
  functions of the same terms. The pack does not carry AP2's mandates: they are a separate record, not SD-JWTs. AP2's
  intent mandate (`purser.mandate.intent.1`, the agent's proposal signed by the agent's key) is not the pack's intent
  commitment, which commits to what the agent was asked.
- **Visa Trusted Agent Protocol** (`src/visa/tap.ts`, `src/visa/tapRail.ts`): a TAP checkout's card charge row records,
  in its origin, the agent's TAP key id, the nonce and the merchant layer's verdicts on both signatures
  (`src/provenance/origin.ts` `TapEvidence`). The pack names that row by its hash and verdict in `checks`; it does not
  copy the TAP fields yet.
- **Mastercard Agent Pay**: this repository has no Mastercard code, so the pack maps to none of it.

## Checking a pack

`npm run verify-evidence -- pack.json --trust <key>` runs, offline, with Node's own crypto: the pack's shape (zod);
Ed25519 and ML-DSA over the body; the signer is the pinned key; every amount is a canonical two-decimal string and the
paid amount and currency are the mandate's terms'; the terms hash to `terms_sha256`; each assertion verifies over the
terms and its challenge is SHA-256("purser/approve/v1" ‖ terms_sha256); the amount is within the policy or card limit;
the checks are in chain order and the position is the last; each commitment is SHA-256 hex under `purser/intent/v1`; and
each revealed prompt and salt open their commitment. Exit 0 when every check passes, 1 when one fails, 2 when the file
cannot be read.
