# What a payment can and cannot be undone

Purser asks a bank or a network to move money; it never holds the money itself. Once a transfer is accepted, what can
still be undone depends on the rail, not on Purser. Before a payment leaves, it can always be stopped: the CFO's cancel
window, the emergency stop and the alarm pause all act before the bank is called.

| Rail | Once sent | How to ask for it back | Purser's part |
|---|---|---|---|
| SEPA Credit Transfer (Airwallex) | Final once credited | Through the bank: a recall within 10 banking days when it was sent twice or by a technical error, within 13 months for fraud; for a wrong amount or account a request for its return within 13 months (the scheme's rules, read 24 December 2026: `cloud/src/bankRecall.ts`). The payee's bank has 15 banking days to answer and may say no; nothing promises the money back | The dossier and the request id for the bank |
| SEPA Instant | Final within seconds | A recall request; often refused once credited | As above |
| SWIFT / local rails abroad | Final once credited | A recall request (MT192 or the rail's own), no guarantee | As above |
| Alta (testnet) / on-chain | Final | None: a transaction cannot be reversed | None |

Today every rail is a sandbox or testnet: no real money moves. The runbook for a mistaken or unauthorised payment:
[security/runbooks/mistaken-payment.md](security/runbooks/mistaken-payment.md).
