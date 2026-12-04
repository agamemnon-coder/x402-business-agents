# Shared fraud intelligence

**Companies on Purser, and later partner banks, can learn whether a payee account or a supplier's VAT id was reported
as fraud by another participant, without either side showing its own list.** A private set intersection (PSI) built on
an oblivious pseudorandom function: RFC 9497's VOPRF over ristretto255, carried in X-Wing HPKE. The PRF is
**classical**; the transport is post-quantum. Test data only: the demo's accounts are at bank code `PSIX`, which no bank
has.

Code: [`src/fraudintel/`](../../src/fraudintel/). Tests: `test/fraudintel.test.ts` (refusals first),
`test/fraudintel-voprf.test.ts` (RFC 9497 vectors), `test/fraudintel-identifiers.test.ts` (normalisation). Demo:
`npm run fraudintel:demo` (offline, two made-up companies, one made-up fraud account).

## How it works

```
contributor                     evaluator (holds k)                 store (holds tags)              checker
  confirmed fraud case            only oracle for F(k, ·)             tags + sealed reports           pending payment
  x = normalise(account)                                                                              x = normalise(payee)
  B = r·H(x)  ── X-Wing HPKE ──▶  budget, binding, tenant
              ◀── k·B + DLEQ ──   (never sees x, never sees a tag)
  y = H(x, r⁻¹·k·B)  (proof checked against pinned pkS)
  tag = HKDF(y), report = AEAD(HKDF(y), {category, month})
                                  ──────────────────────────────▶   stored, not served below          ◀── snapshot
                                                                     25 accounts / 3 participants
                                                                                                      B' = r'·H(x') ── HPKE ──▶ evaluator
                                                                                                      y' = …; tag' = HKDF(y')
                                                                                                      tag' in snapshot? open report
```

1. **Contribute** (`contributeCase`): a payment the CFO rejected is confirmed as fraud by a named person
   (`confirmFraud`, actor `human` only). Its payee's account (and VAT id, when given) is normalised, blinded and
   evaluated under a request bound to that case's `terms_sha256`; the client stores the tag and a report sealed under a
   key derived from the same PRF output.
2. **Check** (`checkProposal`): before code may pay a payment alone, its payee's identifiers are blinded and evaluated
   under a request bound to the pending payment's `terms_sha256`. The client fetches the list and tests membership
   locally.
3. **Result**: `match` (with the identifier's kind, the category and a time band: under 2 months, 2 to 6, 6 to 12, over
   a year), `no_match`, or `unavailable` (the list is below its minimum). Never who reported it.

## The cryptography, and why this choice

| Option | State on 4 December 2026 | Verdict |
|---|---|---|
| (a) DH-OPRF PSI over ristretto255, RFC 9497 VOPRF | An RFC (December 2023) with test vectors; the group and hash-to-group are RFC 9496 and RFC 9380; `@noble/curves` 1.9.7 (already a dependency, pinned) ships both. Its own OPRF module is commented out in 1.9.7 (`src/ed25519.ts`, `// export const ristretto255_oprf`); the latest release is 2.4.0 (npm registry) | **Used** for the PRF. Implemented here in ~200 lines and held to the RFC's appendix A.1.2 vectors byte for byte |
| (b) A lattice OPRF | Research: Albrecht–Gur ePrint 2024/1459 (ASIACRYPT 2024; "practical-ish", no implementation in the abstract); LeOPaRd ePrint 2024/1615 (CRYPTO 2026; about 138 KB per evaluation, on a new interactive assumption, MLWE-PRF-RU); Beasley ePrint 2026/2010 (September 2026, unreviewed preprint, "the first concrete prototype" of a round-optimal lattice VOPRF: 520 ms client, 109 KB); Leap (EUROCRYPT 2025 artifact, OT-based on the Spring PRF/LWR, about 23 KB amortised per evaluation, with base-OT preprocessing). No standard, no CFRG document, no JavaScript implementation, no test vectors | **Not used**: nothing here is implementable and verifiable today. Revisit when one has a specification and vectors |
| (c) Hybrid: (a) inside the repository's X-Wing HPKE | X-Wing (ML-KEM-768 + X25519), RFC 9180 base mode, already held to its draft's vectors (`docs/security/pq-encryption.md`) | **Used** for the transport: a recorded transcript stays confidential in transit while ML-KEM-768 or X25519 holds. The answer travels under keys exported from the request's own HPKE context (RFC 9180 section 9.8) |

**Which part is classical.** The PRF. Its pseudorandomness, and so the privacy of every list built from it, rests on
the One-More Gap Computational Diffie-Hellman assumption in ristretto255 (RFC 9497 section 7.2.1). Shor's algorithm
recovers `k` from the published public key `pkS`; with `k`, anyone holding a snapshot of the list can hash candidate
accounts and test them against the tags, recovering the list. X-Wing protects the wire, not the list each participant
holds by design. What stands against that: a list is short-lived data (reports expire after 24 months in the store),
the key can be rotated (tags are bound to the evaluator's key id; rotation itself is not built), and input secrecy of
each evaluation is unconditional (RFC 9497 section 7.1): a recorded blinded element says nothing about the account even
to an unbounded adversary.

**Verifiable mode.** VOPRF (mode 0x01), not plain OPRF: every answer carries a batched DLEQ proof that it was made with
the key whose public half the participant pinned. Without it, an evaluator could answer each participant under a
different key and tell their lists apart.

**One kill switch.** Suite `purser.fraudintel/voprf-ristretto255-sha512+x-wing-hpke/v1`, kind `psi-suite` in
[`src/config/cryptoAgility.ts`](../../src/config/cryptoAgility.ts). The client, the evaluator and the store ask it at
every use, and the transport also asks `pq-encryption-suite` for X-Wing. Taking either off (or a malformed override)
refuses everything, fail closed, naming the switch; a payment the company asked to have checked then has no completed
check and goes to the CFO. Probed by `test/support/cryptoProbes.ts` and `npm run crypto-drill`. Listed in the CBOM as
`VOPRF(ristretto255, SHA-512)`, quantum level 0 (`npm run cbom`).

## What each party learns

| Party | Learns | Does not learn |
|---|---|---|
| Contributor | The tags of its own reported accounts | Anything about other contributors' reports |
| Checker | For each of its own payee identifiers: reported or not, and if so the category and a time band; the number of accounts on the list and how many reports each tag has | Who reported; the date; any other account on the list (the reports are sealed under keys only the same account gives) |
| Evaluator | A tenant, a purpose, a `terms_sha256` and uniformly random blinded elements; when | The identifier (unconditionally), its tag, the list, the result |
| Store | Tags, sealed reports, the contributor of each tag (kept for withdrawal and the contributor count, never served), the month received | Any identifier, any report's content, who checked what (checks run on the participant's copy) |
| Network observer | That a tenant talks to the services, and sizes | The content to and from the evaluator (X-Wing HPKE). The store has no transport of its own yet: what it serves is tags and sealed reports, and a deployment would carry it over TLS |

## Against enumeration: budgets, bindings and a minimum list

An IBAN space is small enough to brute-force through an oracle, so the oracle is rationed (`src/fraudintel/evaluator.ts`),
each a refusal before anything is evaluated:

- **A binding**: a check must name a payment of the caller's own tenant waiting for approval (`PENDING_APPROVAL`, a
  supplier, invoice or bank-file payment, looked up in that tenant's own ledger); a contribution must name a payment
  a person confirmed as fraud. A made-up, approved, executed or another tenant's hash buys nothing (`no_binding`).
- **Two elements per binding, once**: an account and a VAT id. A payment cannot be reused for more guesses
  (`binding_spent`).
- **A daily budget per tenant and purpose**: 50 checks and 20 contributions per UTC day by default (`budget`). The store
  caps contributions per day as well.
- **Purser's own client checks the binding's content** before it blinds anything (`payeeIdentifiers`): the account must
  hash (SHA-256 of Purser's account key) to the beneficiary the terms name, and a VAT id must be one this supplier's own
  invoices carry (`not_payee`).
- **A minimum list**: the store serves no snapshot below 25 accounts from 3 contributors (`list_too_small`), so a match
  cannot point at the one company that could have reported it. The check then answers `unavailable` and spends no
  budget. The demo lowers this to 1 and 1, and says so.
- **The static Diffie-Hellman attack** (RFC 9497 section 7.2.3) costs log2(Q)/2 bits of the key's security for Q oracle
  queries; the budget bounds Q per participant per day.

### Residual risk

- **A participant running its own client** can spend each of its pending payments on two identifiers of its choice
  (the evaluator cannot see what is blinded; that is the point). At 50 a day that is about 18,000 targeted tests a
  year: enough to ask "is this one account reported?", far too few to enumerate (one Dutch bank's 10-digit account
  space alone is 10^10). Pending payments come from invoices through the agents, so each costs a filed proposal.
- **Colluding participants** add their budgets.
- **The evaluator and the store together** can test guesses offline (the key and the tags). They are separate classes
  with no shared state here and are meant to be separate services and operators; a threshold evaluator (the key split
  across evaluators, each answering with its share) is not built.
- **Poisoning**: a contributor can report an honest account. A match only holds a payment for the CFO; contributions
  are bound to person-confirmed fraud cases and budgeted, and a contributor can withdraw its own report. There is no
  dispute process.
- **Metadata**: the list's size and each tag's number of reports are visible to checkers; the evaluator sees when each
  tenant checks and links it to a terms hash (which reveals nothing of the terms).
- **Side channels**: scalar arithmetic is JavaScript BigInt, not constant time (RFC 9497 section 7.4); the point
  multiplications on secrets use `@noble/curves`' constant-time ladder.
- **Pinning**: participants pin the evaluator's keys (`kid` over the X-Wing and OPRF public keys); the keys are not yet in
  Purser's key-transparency log.

## Effect on payments

A match never pays and never approves. It holds; the CFO decides with the passkey, as for any payment.

- **Off by default, per company**: `fraud_intel.check` (`off` | `on`), a CFO policy rule (`src/policy/rules.ts`).
  Turning it off is a loosening signed with Face ID (`src/policy/loosens.ts`, `src/fraudintel/rule.ts`); turning it on
  tightens.
- **Where it acts**: `approveWithinLimit` (`src/policy/approvals.ts`), the one place code approves a payment alone, asks
  `fraudIntelHold`: a match recorded for these exact terms holds them (whatever the setting now); with the check on, so
  does the absence of a completed check (`no_match` or `unavailable`), so a check that failed, was refused or never
  ran sends the payment to the CFO (`payment.fraud_intel_held`, code `fraud_intel`). The Checker's code findings
  (`src/ap/checkerCore.ts`) are pure and run on an invoice before any payment exists, so a check cannot be bound there;
  the payee cooling-off and the Verification of Payee check at the execution guard are untouched.
- **When it runs**: `payApInvoice` (`src/ap/pay.ts`) calls an optional `fraudIntel` hook on the payment just filed,
  before code decides whether it is paid alone; `payeeFromReading` turns the invoice's reading into untrusted input.
- **Recorded**: `fraud_intel_checks` and the audit log (`fraudintel.checked`, `fraudintel.match`,
  `fraudintel.fraud_confirmed`, `fraudintel.contributed`) carry the proposal, the terms hash, the identifier kinds,
  categories and bands. Never an account number, a tag or a reporter (`test/fraudintel.test.ts` dumps every table, the
  evaluator's log, the store and the whole wire transcript and searches them for each account in five forms).

## Normalisation

Before blinding (`src/fraudintel/identifiers.ts`), parsed with zod first (invariant 6): printable ASCII and spaces only
(no zero-width or control characters, no lookalike letters), at most 64 characters, then spaces, no-break spaces, hyphens
and dots dropped and the rest upper-cased. An IBAN must pass ISO 13616 (country length, mod 97); a UK account is the
same identifier as a GB IBAN or as sort code and account (`gb:<sort>:<account>`, as Purser's account key writes it); a
US account needs a valid ABA checksum and drops leading zeros as Purser's key does; a VAT id needs an EU prefix (Greece
as `EL`). The PRF input is `purser.fraudintel/v1\n<kind>:<value>`, domain-separated (RFC 9497 section 7.3). A refusal
never repeats what it was given.

## Tenant isolation

Every request is sealed with the tenant inside the HPKE info and header; the evaluator compares it with the caller's
authenticated session before it opens the body (`tenant_mismatch`, invariant 4), and looks the binding up in that
tenant's own ledger only. The store answers only participants in their role. No raw identifier is stored anywhere, and
no log carries one (invariant 7).

## Not done

- Deployment: the evaluator and the store run in-process (`test/fakes/fraudIntel.ts`); no Purser Cloud route, no
  operator separation, no persistent store, no participant onboarding.
- Wiring the hook: `payApInvoice` takes `agents.fraudIntel`, but no caller passes one yet.
- Key rotation and key transparency for the evaluator's keys; a threshold evaluator.
- A dispute and expiry process for reports beyond a contributor's own withdrawal and the 24-month retention.
- The CFO's approval screen does not show the recorded result yet (`fraudIntelChecks` reads it).
- Other account forms (a German account and bank code without an IBAN, other national schemes).

## Sources (opened 4 December 2026)

- RFC 9497, Oblivious Pseudorandom Functions (OPRFs) Using Prime-Order Groups: <https://www.rfc-editor.org/rfc/rfc9497.txt>
  (sections 2.2, 3.2.1, 3.3.2, 4.1, 5.1, 7.1, 7.2.1, 7.2.3, 7.3, 7.4; appendix A.1.2)
- RFC 9180, Hybrid Public Key Encryption, section 9.8 (Bidirectional Encryption): <https://www.rfc-editor.org/rfc/rfc9180.txt>
- Albrecht, Gur, Verifiable Oblivious Pseudorandom Functions from Lattices: Practical-ish and Thresholdisable, ePrint 2024/1459: <https://eprint.iacr.org/2024/1459>
- Esgin, Steinfeld, Tairi, Xu, LeOPaRd: Towards Practical Post-Quantum Oblivious PRFs via 2HashDH Paradigm, ePrint 2024/1615: <https://eprint.iacr.org/2024/1615>
- Li, Wang, Zhang, Beasley: Efficient Zero-Knowledge Proofs for Lattice-based Round-Optimal Oblivious Pseudorandom Functions, ePrint 2026/2010: <https://eprint.iacr.org/2026/2010>
- Heimberger, Kales, Lolato, Mir, Ramacher, Rechberger, Leap: A Fast, Lattice-based OPRF With Application to Private Set Intersection, EUROCRYPT 2025 artifact: <https://artifacts.iacr.org/eurocrypt/2025/a3/>
- `@noble/curves` on the npm registry (latest 2.4.0) and its 1.9.7 source in this repository's `node_modules` (`src/ed25519.ts`)
- X-Wing and HPKE-PQ: as [pq-encryption.md](pq-encryption.md) cites them (draft-connolly-cfrg-xwing-kem-11, draft-ietf-hpke-pq-05)
