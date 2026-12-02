# A payment's authorisation dossier

**One payment's whole case for an auditor or a bank dispute, read from Purser's ledger, as JSON that checks offline
and as a PDF a person reads.** Test money only: the Airwallex sandbox or a simulated bank.

```bash
npm run dossier -- P-0001                      # or the invoice's id (AP-0001), or the transfer's id
npm run dossier -- --verify purser-dossier-P-0001.json --trust <the company's audit checkpoint key>
```

The first writes `purser-dossier-P-0001.json` and `.pdf` from the ledger in `KIT11_DB`, read only. In Purser Cloud the
same dossier is `GET /v1/engine/proposals/{id}/dossier` (a read key is enough), and `?format=pdf` gives the PDF. The code
is `src/dossier/` (`dossier.ts` reads it, `verify.ts` checks it, `pdf.ts` prints it); the tests are
`test/payment-dossier.test.ts` (on a test ledger the demo flow fills: an invoice e-mailed in, checked, signed with a
software passkey, paid on the fake Airwallex sandbox) and `test/cloud-engine-dossier-shadow.test.ts`.

## What it holds

| Section | What | From |
| --- | --- | --- |
| `payment` | The payee, the account as people are shown it (last four and BIC), the amount, the status, who filed it and when | `proposals`, the terms |
| `terms` | The exact terms, their SHA-256 as filed and recomputed now, and the passkey's challenge, SHA-256("purser/approve/v1" ‖ the hash) | `proposals` |
| `approvals` | Each decision, its method and time; each passkey that signed (credential id, label, counter, when verified) with its signed assertion; co-signers | `approvals`, `passkey_assertions`, `passkeys`, `cosignatures` |
| `signature` | Whether the approval on record stands on its signature now: the same check the execution guard makes before any transfer | `approvalSignatureRefusal` (`src/policy/signedApproval.ts`) |
| `policy` | The CFO policy in force when it was filed and when it was signed: the limit to pay alone, four eyes, two people, the second key, the unusual-amount and first-payment rules; each version's rules checked against its recorded hash | `policy_versions` |
| `checks` | The invoice's findings and status, how its e-mail was authenticated (SPF, DKIM, DMARC), the Checker agent's decision, and the payment's steps in the audit log | `ap_invoices`, `ap_documents`, `audit_log` |
| `rail` | Each transfer's id, request id, status, amount and fee | `transfers` |
| `audit` | The audit rows of this payment with their hashes, the whole chain's verification and head, and the latest signed checkpoint with whether it covers these rows | `audit_log`, the checkpoint store |
| `verify` | How to check it offline | |

Accounts appear only as the ledger keeps them in the terms (last four and BIC); audit payloads are stored masked.

## Checking it offline

`npm run dossier -- --verify <file>` uses Node's own crypto and nothing else (no network, no ledger):

1. **terms hash**: the canonical JSON of the terms hashes to `terms.sha256`, and every approval names that hash;
2. **signature n**: each passkey's ES256 signature verifies with its public key over SHA-256("purser/approve/v1" ‖
   that hash), for the stated site, with user verification (the same check as `npm run verify-receipt`);
3. **audit rows**: each row hashes to its `row_hash` from its `prev_hash`, and the row that records the approval names
   these terms;
4. **checkpoint**: its Ed25519 (and, when hybrid, ML-DSA-65) signature verifies, it covers these rows, and with
   `--trust` (or `PURSER_CHECKPOINT_TRUST`) its key is the company's.

One cent changed in the terms, one audit row changed, or one byte of a signature changed, and it says `NOT VALID` and
which check failed (tested). What it does not prove on its own: who holds a passkey; that these are all of the
payment's rows; that the checkpoint key is the company's unless you pin it. For the whole chain, run
`npm run verify-audit` on the company's ledger or audit export with the same key trusted: its row at
`audit.checkpoint.entries` must hash to `audit.checkpoint.head`. The transfer id is the rail's own: look it up in the
Airwallex sandbox (test money).
