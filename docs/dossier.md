# A payment's authorisation dossier

**One payment's whole case for an auditor or a bank dispute, read from Purser's ledger, as JSON that checks offline
and as a PDF a person reads.** Test money only: the Airwallex sandbox or a simulated bank.

```bash
npm run dossier -- P-0001                      # or the invoice's id (AP-0001), or the transfer's id
npm run dossier -- --verify purser-dossier-P-0001.json --trust <the company's audit checkpoint key>
```

The first writes `purser-dossier-P-0001.json` and `.pdf` from the ledger in `KIT11_DB`, read only. In Purser Cloud the
same dossier is `GET /v1/engine/proposals/{id}/dossier` (a read key is enough; save the answer's `dossier` field as the
file to check), and `?format=pdf` gives the PDF. The code is `src/dossier/` (`dossier.ts` reads it, `signature.ts` signs
it, `verify.ts` checks it, `pdf.ts` prints it); the tests are
`test/payment-dossier.test.ts` (on a test ledger the demo flow fills: an invoice e-mailed in, checked, signed with a
software passkey, paid on the fake Airwallex sandbox) and `test/cloud-engine-dossier-shadow.test.ts`.

Make it where the runner runs (`npm run relay`), or with the runner's keys. The command loads the runner's enrolment seal
key (`PURSER_ENROLMENT_SEAL_KEY`, or `passkey-seal.key` in `KIT11_KEYS_DIR`), as the execution guard's process does: with
it, a passkey written straight into the ledger's file signs nothing in the dossier. Without that key, and with a passkey
in the ledger, no dossier is made: it exits 1, says why, and makes no key of its own (tested). `--verify` needs no key of
the runner.

## What it holds

| Section | What | From |
| --- | --- | --- |
| `payment` | The payee, the account as people are shown it (last four and BIC), the amount, the status, who filed it and when | `proposals`, the terms |
| `terms` | The exact terms, their SHA-256 as filed and recomputed now, and the passkey's challenge, SHA-256("purser/approve/v1" ‖ the hash) | `proposals` |
| `approvals` | Each decision, its method and time; each passkey that signed (credential id, label, counter, when verified) with its signed assertion; co-signers | `approvals`, `passkey_assertions`, `passkeys`, `cosignatures` |
| `signature` | Whether the approval on record stands: the execution guard's check, with a payment that has begun held to the rules in force when it was approved ([below](#by-which-rules-a-paid-payment-is-judged)) | `approvalSignatureRefusal` (`src/policy/signedApproval.ts`) |
| `policy` | The CFO policy in force when it was filed and when it was signed: the limit to pay alone, four eyes, two people, the second key, the unusual-amount and first-payment rules; each version's rules checked against its recorded hash | `policy_versions` |
| `checks` | The invoice's findings and status, how its e-mail was authenticated (SPF, DKIM, DMARC), the Checker agent's decision, and the payment's steps in the audit log | `ap_invoices`, `ap_documents`, `audit_log` |
| `rail` | Each transfer's id, request id, status, amount and fee | `transfers` |
| `audit` | The audit rows of this payment with their hashes, the whole chain's verification and head, and the latest signed checkpoint with whether it covers these rows | `audit_log`, the checkpoint store |
| `verify` | How to check it offline | |
| `company_signature` | The company's signature over the whole dossier, or `signed: false` with the reason in plain words | the audit checkpoint key |

Accounts appear only as the ledger keeps them in the terms (last four and BIC); audit payloads are stored masked.

## The company's signature

The dossier is signed as a whole when it is made, with the company's audit checkpoint key (`src/dossier/signature.ts`):
Ed25519 over `purser.payment-dossier/v1`, a zero byte and the dossier's canonical JSON (RFC 8785, everything but the
signature bytes), and ML-DSA over the same JSON under the same label when the key has its ML-DSA half, as the hosted
engine's has. The label is the dossier's own, so a checkpoint's or an intent's signature never passes as a dossier's, nor
the other way round. The private key never leaves the signer.

It is not signed, and says so, when no checkpoint key is set, when the key cannot be used, or when the ledger does not
match its latest signed checkpoint. A dossier made before 24 December 2026 has no signature: it stays readable, and the
check says what it is (below).

The PDF carries no signature. It is for reading; only the JSON file can be checked.

## Checking it offline

`npm run dossier -- --verify <file> --trust <key>` uses Node's own crypto and nothing else (no network, no ledger).
A file that two readers could read as two payments is `NOT VALID` before anything else is asked: one with a field twice, or with one
named `__proto__` at any depth, which a program can pass over without a word. Of any other file:

1. **terms hash**: the canonical JSON of the terms hashes to `terms.sha256`, and every approval names that hash;
2. **payment block**: the payee, account, amount, currency, reference and invoice number shown are the ones those terms say;
3. **signature n**: each passkey's ES256 signature verifies with its public key over SHA-256("purser/approve/v1" ‖
   that hash), for the stated site, with user verification (the same check as `npm run verify-receipt`);
4. **approval stands**: when an approval is on record, or the payment is approved, executing, executed or failed, the
   approval was made by a passkey or by the CFO's policy, and Purser found that it stood when the dossier was made
   (`signature.verifies`), with the execution guard's own check ([by which rules](#by-which-rules-a-paid-payment-is-judged)). A payment that still waits, or that was rejected, has no such line;
5. **audit rows**: each row hashes to its `row_hash` from its `prev_hash`, and the row that records the approval names
   these terms;
6. **company signature**: the key you pinned with `--trust` (or `PURSER_CHECKPOINT_TRUST`) signed this whole dossier;
7. **checkpoint**: its Ed25519 (and, when hybrid, ML-DSA) signature verifies and its key is the pinned one. The rows in a
   dossier are one payment's only, so they do not run on to the row the checkpoint signed. A genuine checkpoint beside
   them therefore does not show that they are in the company's log; the company's signature on the dossier does.

Get the key from the company itself (in Purser Cloud, `GET /v1/audit/checkpoint-keys`), never from the file: anyone can
make a dossier and sign it with a key of their own.

| It says | Exit | It means |
| --- | --- | --- |
| `VALID` | 0 | Every check passes, and the company's key, the one you pinned, signed this whole dossier |
| `CONSISTENT, NOT TIED TO THE COMPANY` | 3 | The paper agrees with itself, and that is all: no key pinned, or no company signature. Anyone can make such a paper about a payment that never was |
| `CONSISTENT, NOT TIED TO THE COMPANY'S AUDIT LOG` | 3 | The company signed it, but it holds no signed checkpoint |
| `NOT FULLY CHECKED` | 3 | The post-quantum half of the company's signature, or of the checkpoint's, could not be checked, because the library `@noble/post-quantum` is not installed here: install it (`npm ci`) and check again. It says nothing against the paper. A paper signed by another key than the one you pinned is `NOT VALID` here too: whose key it is, is asked first (tested) |
| `NOT VALID` | 1 | Something was changed, does not verify, is signed by another key than the one you pinned, or the approval on record does not stand; it names the check |

One cent changed in the terms or in the payment block, one audit row changed, one byte of a signature changed, or a
signature taken from another record: `NOT VALID` (tested). An invented payment beside a genuine checkpoint, a dossier with
its checkpoint or its signature taken out, and an invented row "linked" to the checkpoint by hashes alone are never `VALID`
(tested).

The company's key signs what its ledger says, and someone who can write the ledger's file can add an approval row and a
rightly hashed audit row to it. Such an approval has no passkey signature and no policy record behind it, so the dossier
is `NOT VALID` with the company's own signature on it (tested), as the execution guard would refuse the payment. Adding a
passkey of their own to the file, with a genuine signature by it, changes nothing: the enrolment ceremony did not seal
that passkey (tested, also with the command itself). In Purser Cloud sealing is off, because only the engine's own code
writes a company's ledger there; the company's key log, where it is on, says which keys count. The same
answer comes for an honest payment whose approval no longer stands, for example because the CFO's key was revoked before
the payment began: it is not a payment anyone should read as approved.

### By which rules a paid payment is judged

The execution guard asks today's policy before money moves, and the dossier of a payment that has not begun does the same.
Once a payment is executing, executed, or failed with a payout that may be out, the dossier asks how many people had to
sign when it was approved: the policy version in force then, and what the payee had been paid by then. So a payment one
person signed and that was paid stays `VALID` when the CFO sets four eyes afterwards, and one that needed two people and
has one signature is `NOT VALID`, also after four eyes is switched off (both tested).

The post-quantum key beside the passkey is judged the same way, also for both of its settings: whether its signature was
required (`approval.pq_required`, in force from the company's first such key) and whether a key unlocked with a PIN
counted (`approval.pq_pin_fallback`). A payment signed with the passkey alone while the CFO had switched the requirement
off stays `VALID` once it is on again, and one signed that way while it was on is `NOT VALID`, also after it is switched
off (tested both ways, for both settings). Only a change the CFO signed loosens this, from the row where it ran: a setting
or a log row written into the file, or an old change written into the log again, does not (tested). The execution guard
counts a signed change the same way, at its first row only (tested for both settings).

The version is taken from the audit log (`src/policy/ruleAtApproval.ts`): the approval's own row names it, it is the last
version recorded before that row, and its rules hash to what the log recorded. Where that does not hold, for example
because the version was taken off the approval or its rules were rewritten, the rules it was approved under cannot be
established and the dossier is `NOT VALID`: today's policy, which may be looser, does not decide in their place (tested).
Only an approval from before policy versions were kept, with no version recorded in the log before it, is judged by
today's policy, as in the guard. The execution guard always asks today's policy; it never reads old rules.

How many people had to sign therefore rests on the ledger's own policy rows, and someone who can write the ledger's file
can add to those: the number is what the ledger says, not something the CFO's signature proves.

One thing still follows today's settings: the number of days in which conversions to the same currency are added up for
four eyes (`ap.split_days`).

The dossier is read at one moment: while it is read, nothing else can write to the ledger, so a runner that pays at the
same time cannot leave a checkpoint in it that counts more rows than its chain (tested).

What `VALID` means is that the company's own ledger said this when the dossier was made. It does not prove who holds a
passkey, that these are all of the payment's rows, or that the bank moved the money. For the whole chain, run
`npm run verify-audit` on the company's ledger or audit export with the same key trusted, and compare the rows. The
transfer id is the rail's own: look it up in the Airwallex sandbox (test money).
