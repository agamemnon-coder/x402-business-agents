# PCI DSS scope assessment (P24-022)

**Conclusion: Purser stores, processes and transmits no cardholder data, so it is out of PCI DSS scope as a service
provider.** Re-assess before any change to the card rail.

| Question | Answer | Where |
|---|---|---|
| Does Purser see a full card number (PAN), CVV or PIN? | No. Cards are issued and held by Airwallex Issuing; Purser keeps the card's id and last four digits only | `src/airi/`, data classification |
| Does Purser transmit card data? | No. Purser calls Airwallex's API with card ids and limits, never a PAN | `src/airi/` |
| Card display to the cardholder | Airwallex's own hosted/secure display, not Purser's page | Airwallex Issuing |
| Which SAQ, if any? | None for Purser while the above holds. A company issuing cards is Airwallex's customer; Airwallex carries PCI DSS Level 1 for issuing | Airwallex's attestation (partner's) |
| Today | Sandbox only: test cards, no real card numbers | — |

Triggers for a new assessment: showing a full card number, accepting card payments in, or storing card data in any log.
