# What a payment can and cannot be undone

Purser asks a bank or a network to move money; it never holds the money itself. Once a transfer is accepted, what can
still be undone depends on the rail, not on Purser. Before a payment leaves, it can always be stopped: the CFO's cancel
window, the emergency stop and the alarm pause all act before the bank is called.

| Rail | Once sent | How to ask for it back | Purser's part |
|---|---|---|---|
| SEPA Credit Transfer (Airwallex) | Final once credited | A recall through the bank: 10 banking days for an error, 13 months for fraud; the payee must agree unless the bank finds fraud | The dossier and the request id for the bank |
| SEPA Instant | Final within seconds | A recall request; often refused once credited | As above |
| SWIFT / local rails abroad | Final once credited | A recall request (MT192 or the rail's own), no guarantee | As above |
| Alta (testnet) / on-chain | Final | None: a transaction cannot be reversed | None |

Today every rail is a sandbox or testnet: no real money moves. The runbook for a mistaken or unauthorised payment:
[security/runbooks/mistaken-payment.md](security/runbooks/mistaken-payment.md).
