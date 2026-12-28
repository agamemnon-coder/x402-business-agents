<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Partner notaries

**Approval notaries run by independent organisations, a bank or a payment partner, so that above a threshold a payment needs the CFO, one of the owner's notaries and a notary the owner does not run. Trust no longer rests only with Purser's owner.**

[Why](#why) · [Design](#design) · [What a partner learns](#what-a-partner-learns) · [The protocol](#the-protocol) · [Liveness](#liveness-partners-down-means-payments-wait) · [Onboarding a partner](#onboarding-a-partner) · [Limits](#limits) · [Code and tests](#code-and-tests)

</div>

Test money only: the notaries co-sign payments on the Airwallex sandbox and the Alta testnet, like everything else in
Purser. No partner runs a notary yet: everything below is built and tested offline, in process.

## Why

The [approval notaries](approval-notary.md) N1 (the Windows VPS), N2 (the Linux ThinkPad) and N3 (the offline recovery
notary) are all run by the owner. They stop a database writer, an admin key, a Worker bug or a swapped CFO passkey; they
do not stop the owner, or whoever holds every one of the owner's machines. A partner notary is the same notary code run
by someone else, on their own machine, with their own key. Above the partner threshold a payment then needs four
independent agreements: the CFO's passkey, Purser's own checks, an owner notary, and k partner operators.

## Design

**The quorum.** The notary policy keeps its owner tiers (above the CFO's solo limit any 1 of N1, N2; above a higher
threshold 2 of N1, N2, N3) and gains an optional partner section, `quorum.partners`:

| Amount (in the policy's currency) | Who must sign |
| --- | --- |
| At or below the CFO's solo limit | The CFO |
| Above the solo limit | The CFO and the owner tier (as before) |
| Above a partner tier's threshold (never below the owner's first tier) | The CFO, the owner tier, **and k distinct partner operators** of the partners the tier names |

An amount in another currency, or one the guard cannot read, counts as the highest tier of each. **Distinct operators
count, not rows or keys**: each partner entry names its `operator` (`bank-a`, `psp-b`), two keys of one operator count
once, a tier may not ask for more operators than it names, and no partner may be operated by `owner`.

**How a partner enters, only through a policy change the CFO signed.** A partner is an entry in the notary policy:

```json
{ "name": "P1", "operator": "bank-a", "key_id": "…", "ed25519": "…", "ml_dsa_65": "…",
  "tenant": "<32 hex: the opaque reference the partner knows the company by>",
  "enrolment_sha256": "<the hash of the partner's own minimal enrolment>", "status": "active" }
```

The notary policy is the chain of versions anchored to the genesis pin outside the database (`PURSER_NOTARY_GENESIS`,
[approval-notary.md](approval-notary.md#the-policy-cannot-be-lowered-from-one-place)). A version that registers a partner
must, like any version, be signed by the CFO's passkeys that the version before it pinned and recorded by the owner's
online notaries (their receipts). On top of that, the chain requires for every active partner its own **receipt** of its
enrolment, signed with the key pinned for it. So:

- **A database writer alone can never add, swap or remove a partner.** A partner key written into a stored version no
  longer hashes to what the CFO signed; a version inserted without the CFO's signature does not chain to the pin; both
  refuse every payment out (nothing is switched off). Deleting the newest version leaves Purser asking for co-signatures
  under a policy hash the owner's notaries no longer sign under: refused too (`test/notary-partners.test.ts`).
- **Cooling-off.** A key counts only `cooling_off_hours` (24 to 720, the CFO chooses; 72 in the examples) after the
  version that first named it stood, by the notaries' signed receipts, not by a database time. A co-signature it made
  during its cooling-off never counts, even later. Purser does not even ask a partner still in its cooling-off.
- **Revocation.** A later version marks the partner `revoked`, or drops it. A revoked key never comes back in any later
  version (the chain refuses it), and while pinned a key keeps its operator and tenant reference: a new operator or
  tenant is a new key, with its own cooling-off.
- **Key transparency.** Every notary key registered or revoked along the chain, the owner's and the partners', is a leaf
  of the **notary-key log**, an RFC 9162 Merkle tree built with the approver-key log's own code
  ([key-transparency.md](key-transparency.md), `src/keylog/merkle.ts`). The log is derived from the verified chain, so it
  says exactly what the guard counts. A partner checks with an inclusion proof that its key is the one registered
  (`npm run notary -- keylog <key id>`), and watches that no other key is registered under its operator's name: a swapped
  partner key would be a new `register` entry naming that operator. Its entries carry no tenant reference.

**Tenants (invariant 4).** Each partner knows the company only by a random 32-hex tenant reference, one per partner, so
two partners cannot link their views. A partner co-signature names its tenant reference, and Purser counts it only when
that is the reference this company's policy pins for that partner: a bank serving many companies with one key cannot
have a co-signature for one company counted for another. On the partner's side everything is kept by tenant: its
enrolments, and its replay store.

## What a partner learns

| A partner holds or is sent | What it is | Why |
| --- | --- | --- |
| The tenant reference | 32 random hex characters, its own | To find the CFO keys it pinned |
| The CFO's passkeys | Public keys (SubjectPublicKeyInfo), credential ids, RP id, origin, an opaque person label (`person-1`) | To check the CFO's signature itself |
| How many people must sign, the longest window | `min_people`, `max_window_hours` | Four eyes (different passkeys of different people: one key under two ids, or one name written two ways, counts once), and stale approvals |
| The bands it co-signs | The partner tiers' thresholds and currency (`EUR>5000.00`) | Its own scope |
| Per payment: `terms_sha256` | SHA-256 of the exact terms | What the CFO signed, and what it co-signs |
| Per payment: the request id | An opaque UUID derived from the company's secret key and the bill | Never pay twice |
| Per payment: the band, the expiry, Purser's clock | `EUR>5000.00`, a UTC time, a UTC time | Its scope, the window, clock skew |
| Per payment: the CFO's assertions | client data (the challenge and Purser's origin), authenticator data (RP id hash, flags, a counter), the signature; **no user handle, no extension results** | To verify the signature |

**A partner never sees** the terms, the invoice or any of its text, the supplier, the payee or its Airwallex beneficiary
id, an IBAN or account number, the exact amount, the company's name or id, the payee allow-list, the owner's notaries,
or the other partners. It learns when payments above its band are approved, how many, and the CFO passkey's counter.
The request is strict: a partner notary refuses a body that carries anything more (`bad_request`), and Purser's request
builder (`partnerRequest`) cannot add it. `test/notary-partners.test.ts` holds the body to exactly these seven fields.

## The protocol

`POST /v1/partner/cosign` (JSON, strict):

```json
{ "v": "purser.notary.partner-cosign/v2", "tenant": "…32 hex…", "terms_sha256": "…64 hex…", "request_id": "…",
  "band": "EUR>200.00", "expires_at": "2026-12-04T12:00:00.000Z", "sent_at": "2026-12-04T10:00:00.000Z",
  "assertions": [ … ], "hybrid_required": true }
```

Since 4 December 2026 (v2, PAP-1 section 9.3, [docs/spec/pap-1.md](../spec/pap-1.md)): `assertions` carries, beside each
CFO signature (ES256), its bound post-quantum leg's ML-DSA signature over the same challenge, and the partner checks
both against the keys pinned at enrolment; `hybrid_required` can only add to what the enrolment requires. A request
without `v` (v1) is refused, and a partner that predates v2 refuses a v2 request: neither side misreads the other.

The partner checks, in order, and refuses with the status and code shown:

| Check | Refusal |
| --- | --- |
| The body is exactly these fields, well formed; at least one assertion | 400 `bad_request` |
| The tenant has an enrolment in force here | 403 `not_enrolled` |
| That enrolment names this notary's key | 403 `not_this_partner` |
| `sent_at` within 5 minutes of the partner's clock | 409 `clock_skew` |
| Not expired; not longer than `max_window_hours` | 403 `outside_window` |
| The band is one the tenant enrolled | 403 `band_not_enrolled` |
| Every assertion is a pinned passkey's, over SHA-256("purser/approve/v1" ‖ terms_sha256), user present and verified, on the pinned origin and RP id; enough people; both legs when an ML-DSA passkey is pinned | 403 `not_approved` |
| Never co-signed these terms, or this request id, for this tenant before | 409 `replay` (the same request again gets the same co-signature back) |

Then it records, fsynced, and answers its co-signature: Ed25519 and ML-DSA-65 over

    "purser.notary.partner/v1" ‖ 0x00 ‖ terms_sha256 ‖ enrolment_sha256 ‖ tenant ‖ band ‖ 0x00 ‖ request id ‖ 0x00 ‖ expires_at ‖ 0x00 ‖ notarized_at

under its own context, so it can never pass for an owner notary's co-signature or a receipt. Purser verifies both halves
with the pinned key, and that every field is this payment's: the terms' hash, the request id, the expiry, the band the
amount really falls in, the tenant reference and enrolment hash pinned for this partner. The receipt of an enrolment is
both signatures over `"purser.notary.partner/enrolment/v1" ‖ 0x00 ‖ enrolment_sha256 ‖ tenant ‖ 0x00 ‖ active_from`.
`POST /v1/partner/enrol` takes a later version of a tenant's enrolment signed by the keys already trusted, in force after
`NOTARY_ENROL_DELAY_HOURS` (24 by default); the first one is accepted only on the partner's console.

## Liveness: partners down means payments wait

If the partner notaries of a tier cannot be reached, refuse, or are in their cooling-off, **payments above the partner
threshold wait**. The policy never falls back to fewer signers: the owner's notaries alone never pay above it, whatever
happens. The guard's refusal, recorded as `execution.refused_unsigned` and shown with the blocked payment, says so in
these words: *"the payment waits until enough partner notaries co-sign: the policy never falls back to fewer signers"*;
`npm run notary -- show` repeats them under `partners_down`. The same approval pays once enough partners answer (until its terms expire). Revoking the last partner of
a tier keeps the tier: payments above it wait for a new partner's cooling-off, or for a CFO-signed version that lowers
the tier. To keep paying while one partner is down, name more partners of other operators than k.

## Onboarding a partner

For the partner (a bank, a payment partner), on its own machine:

1. Run the reference notary as a partner: `docker build --build-arg NOTARY_ROLE=partner -t purser-partner-notary notary/`
   and [notary/deploy/partner/compose.yml](../../notary/deploy/partner/compose.yml) (base image pinned by digest, uid
   1000, read-only root filesystem, no capabilities, no new privileges; listens on 127.0.0.1, behind your own TLS front),
   or the [Windows or Linux installer](approval-notary.md#windows-n1-the-vps-in-france) with `NOTARY_ROLE=partner` added
   to the service's environment by hand (the installers do not set it yet). The first start makes its own key pair. Back the two key files up ([key backup](approval-notary.md#key-backup)).
2. `node dist/cli.js keys` prints `{ key_id, ed25519, ml_dsa_65 }`. Save it as `keys.json`; send it to the company.
3. Prove conformance before any company relies on it, against a staging instance or a fresh data folder:
   `npm run notary:conformance -- init --keys keys.json`, enrol the two test tenants it writes on the notary's console
   (`node dist/cli.js partner-enrol notary-conformance/bundle-a.json --yes`, and `bundle-b.json`), restart it, then
   `npm run notary:conformance -- --url <your notary>`. The kit plays Purser and a CFO with throwaway test keys and runs
   17 cases: a valid request is co-signed and verifies, the same request returns the same co-signature, a refusal
   consumes nothing; refused: one cent, no CFO signature, a passkey not enrolled, a flipped bit, replay both ways, clock
   10 minutes behind and ahead, an expired approval, a window too long, tenant A's reference with tenant B's signature, a
   tenant never enrolled, a band not enrolled, and a request that carries the terms. It exits non-zero if any case fails.
   `npm run notary:conformance -- --self-test` runs it against the reference notary on 127.0.0.1.

For the company, on the runner:

4. `npm run notary -- partner-enrol partner.json` with `{ "name": "P1", "key_id": "<from keys.json>", "version": "1",
   "currency": "EUR", "thresholds": ["5000.00"], "min_people": "1", "max_window_hours": "24" }`; the CFO approves it with
   the passkey within 7 days, and the partner enrols it within the same 7 days (`thresholds`: every partner tier the
   partner is named in; it co-signs those bands only).
   `npm run notary -- partner-bundle <proposal id> > p1-bundle.json` and hand `p1-bundle.json` to the partner. It holds no secret, no payee, no amount and not the company's name.
5. The partner, on its console: `node dist/cli.js partner-enrol p1-bundle.json`. It shows each passkey's fingerprint:
   compare them with the fingerprints the company gives on the partner's own channel (its onboarding, not the bundle),
   and type `yes` only if they match. It prints its receipt: hand it back to the company as `receipt-P1.json`.
6. A new policy version that registers the partner: `npm run notary -- enrol settings.json` with, besides the owner's
   settings, `"partners": { "cooling_off_hours": "72", "tiers": [{ "above": "5000.00", "k": "1", "from": ["P1"] }],
   "notaries": [{ "bundle": "p1-bundle.json", "operator": "bank-a", "keys": <keys.json> }] }`. The CFO approves it; carry
   its bundle to the owner's notaries as for any change; adopt it with their receipts and the partner's:
   `npm run notary -- adopt bundle.json receipt-N1.json receipt-N2.json receipt-N3.json receipt-P1.json --url P1=https://notary.partner.example`.
   Every later version is adopted with each active partner's receipt again (the same file, while its enrolment is the
   same).
7. The partner counts after its cooling-off. `npm run notary -- show` says from when; `npm run notary -- keylog <key id>`
   prints the inclusion proof to hand the partner, who checks it and keeps the root.

To revoke: the same `enrol` with the partner's `"status": "revoked"` (or without it), signed by the CFO, recorded by the
owner's notaries, adopted. A change of the CFO's passkeys is a new partner enrolment version (same `tenant`) to each
partner, then a policy version with the new `enrolment_sha256`.

## Limits

- **Purser's guard counts.** As for the owner's notaries ([approval-notary.md, threat model](approval-notary.md#threat-model)),
  the code that counts co-signatures runs where Purser runs. A deployment that holds the bank key can pay without any
  notary. Closing this needs the bank credential behind the notaries; not built.
- **A partner cannot check what it never sees.** It checks the CFO's signature over a hash, not the payee, the amount or
  that the terms are a payment. The owner's notaries check those; Purser recomputes the band from the real terms and
  refuses a co-signature that names another. A Purser that lies to a partner about the band only gets a co-signature its
  own guard refuses.
- **The genesis pin.** Whoever can change it as well as the database can replace the whole policy, partners included
  ([approval-notary.md](approval-notary.md#threat-model)).
- **Revocation takes the owner's notaries.** A revoking version must be recorded by the owner's online notaries; over
  HTTP that waits their delay (24 h by default), on their consoles it is immediate.
- **The notary-key log is not witnessed live.** It is derived from the chain, its root is in the `notary.policy_adopted`
  audit row of every version with a partner section, and a partner can check its inclusion; its heads are not yet sent to the outside witness
  ([witness-vps.md](witness-vps.md)), and it is a log of its own beside the approver-key log, because a notary key
  approves nothing and must never be read as an approval key.
- **Not in the formal model.** The TLA+ model (`formal/PurserPayment.tla`) does not model the notaries, owner or partner;
  nothing in it changed.
- **Purser Cloud.** As for the owner's notaries, the console does not offer these steps yet: the runner's command line is
  the way today, and in Purser Cloud the genesis pin's wiring is not built.

## Code and tests

| What | Where |
| --- | --- |
| The partner notary (the same service, `NOTARY_ROLE=partner`) | [notary/src/partner.ts](../../notary/src/partner.ts) (the decision, the minimal enrolment, its own store by tenant), [http.ts](../../notary/src/http.ts) (routes by role), [cli.ts](../../notary/src/cli.ts) (`partner-enrol`, `partner-show`), [enrolment.ts](../../notary/src/enrolment.ts) (the owner's notaries read the partner section strictly), [Dockerfile](../../notary/Dockerfile), [deploy/partner/compose.yml](../../notary/deploy/partner/compose.yml) |
| Purser's side | [src/notary/partners.ts](../../src/notary/partners.ts) (the section, counting by operator, cooling-off and revocation along the chain, the notary-key log, the minimal request), [policyChain.ts](../../src/notary/policyChain.ts), [guard.ts](../../src/notary/guard.ts) (`notaryRefusal` asks the partner tier after the owner tier), [client.ts](../../src/notary/client.ts) (asks partners only once the owner tier co-signed), [enrolment.ts](../../src/notary/enrolment.ts) (`proposePartnerEnrolment`), `npm run notary` |
| The conformance kit | [src/notary/conformance.ts](../../src/notary/conformance.ts), `npm run notary:conformance` |
| Tests, offline | [test/notary-partners.test.ts](../../test/notary-partners.test.ts): refused: a partner key written into the database, a co-signature from a key no policy registers, a policy change with no CFO signature, inserted in the database, or signed by a passkey swapped in; removing a partner by deleting the newest version; one operator's two keys counted twice; a co-signature over other terms (one cent), another band or another tenant; a revoked partner, and its return; a key in its cooling-off, and what it signed then; partners down (the payment waits, then pays); the request body holds only its seven fields. [test/notary-conformance.test.ts](../../test/notary-conformance.test.ts): the reference notary passes all 17 cases, and a notary that skips the signature, replay, tenant or clock checks is caught |
