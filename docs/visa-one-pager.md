# Purser for Visa's agentic commerce team: one page (X-591-093)

**What it is.** Purser lets a company's AI agents pay suppliers and buy with cards while a person stays in charge:
above the CFO's limit, the CFO signs SHA-256 of the exact terms with a passkey (Face ID), and the payment runs only if
the terms still match that signature. Test money only today: Airwallex sandbox, Airi, Alta testnet.

**Why it matters for Visa Intelligent Commerce.**
- **One credential, one purchase.** Purser binds an Airi-issued Visa credential to one purchase: another amount or a
  second use is refused ([visa-award](visa-award.md#what-visa-asks-and-how-purser-meets-it)).
- **Consumer authentication the agent cannot fake.** The approval is the CFO's passkey over the exact terms, read back
  from Airi's mandate; no model, tool or API can approve.
- **Post-quantum, in part.** On devices that support it, an approval also carries a second, post-quantum signature
  (ML-DSA-87) beside the passkey's; Purser Cloud requires both from a company's first such key on. Audit checkpoints
  are signed with Ed25519 and ML-DSA-65.
- **Proof, not claims.** Every payment leaves a proof bundle anyone can verify offline; every claim here links to a
  dated record ([the proof](../README.md#proof)).

**What ran.** The 14 November run: an agent asked to buy, Purser waited for the CFO's Face ID on the exact terms,
Airi's mandate carried that hash, the purchase went through once and a replay was refused ([record](visa-award.md#what-ran)).

**What we would like to explore with Visa.** Agentic-token lifecycle with per-purchase binding; passkey-bound
consumer authentication as a Visa Intelligent Commerce pattern; a pilot with a business issuing virtual cards to
its agents.

Contact: through [purseragent.com/business](https://kit11.max-31b.workers.dev/business).
