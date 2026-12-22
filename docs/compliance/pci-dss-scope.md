# PCI DSS scope assessment (P24-022)

**Conclusion: Purser stores, processes and transmits no cardholder data, so it is out of PCI DSS scope as a service
provider.** Re-assess before any change to the card rail.

| Question | Answer | Where |
|---|---|---|
| Does Purser see a full card number (PAN), CVV or PIN? | Not of its agents' cards: they are issued and held by Airwallex Issuing; Purser keeps the card's id and last four digits only. Purser asks for no card number, but a supplier's document is stored and read as it was sent, with whatever is printed on it | `src/airi/`, data classification |
| Does Purser transmit card data? | No. Purser calls Airwallex's API with card ids and limits, never a PAN | `src/airi/` |
| Card display to the cardholder | Airwallex's own hosted/secure display, not Purser's page | Airwallex Issuing |
| Which SAQ, if any? | None for Purser while the above holds. A company issuing cards is Airwallex's customer; Airwallex carries PCI DSS Level 1 for issuing | Airwallex's attestation (partner's) |
| Today | Sandbox only: test cards, no real card numbers | — |
| Visa | The cards are Visa cards issued by Airwallex; Purser has no contract with Visa or an acquirer, so no card-scheme rule binds Purser directly | [regulatory-perimeter.md](regulatory-perimeter.md#the-perimeter), row 19 |

PCI DSS is a contractual standard of the card schemes, not a law: it binds a party through its contract with a scheme,
an acquirer or an issuer. Last checked 21 December 2026, against `src/airi/` and the card pages; Purser's own reading,
not a qualified security assessor's.

Triggers for a new assessment: showing a full card number, accepting card payments in, or storing card data in any log.
