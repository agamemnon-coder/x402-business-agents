# Runbook: a mistaken or unauthorised outgoing payment

**Signs:** a supplier says it was not paid, or was paid twice; money went to an account nobody recognises; an approval
nobody remembers. Test money only today: the steps are written for the day a pilot runs on a real rail.

What Purser can and cannot undo: [irrevocable-transfers.md](../../irrevocable-transfers.md). Purser never holds the
money (it is never in the flow of funds); a recall is asked of the bank, not done by Purser.

| Step | Who | Target | What |
|---|---|---|---|
| 1. Stop | CFO | 15 minutes | Pull the emergency stop (passkey). A critical alarm already pauses every payment for at most an hour ([alarm-pause.md](../alarm-pause.md)). |
| 2. Fix the facts | AP clerk | 1 hour | The payment's dossier: who proposed, who approved with which key, the exact terms and their SHA-256, the request id, the bank's transfer id (`npm run audit:report`, or Purser Cloud's dossier PDF). |
| 3. Ask the bank to recall | CFO | Same day | SEPA Credit Transfer: a recall (camt.056) through the bank, within 10 banking days for an error, 13 months for fraud; the payee's bank asks the payee. SEPA Instant and SWIFT: a recall request, with no guarantee. Alta testnet / on-chain: no recall exists. |
| 4. Was it authorised? | CFO with the owner | 1 day | Check the signature over the exact terms against the approver's key (read the dossier from the company's own ledger; it verifies offline, and only with the company's audit key given does the check say VALID). A valid signature by a key that should not have signed: treat it as a lost or stolen key ([lost-passkey.md](lost-passkey.md)); no valid signature: a defect, open a security incident. |
| 5. Tell | Owner | 1 day for the pilot company, 72 hours to the authority if personal data was exposed | The pilot company's CFO, the bank, and, for fraud, the police (a report the bank will ask for). |
| 6. Close | Owner | 1 week | Root cause, the fix with its refusal test, and the dossier kept with the books. |

A payment paid twice: Purser refuses a second payout for the same bill (the request id comes from the company key and
the bill, invariant 3); if one still left, it is a defect: steps 1 to 6, and the duplicate recalled as in step 3.
