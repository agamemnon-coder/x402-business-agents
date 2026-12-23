<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Visa Award

**Purser's Visa Award entry: Visa Intelligent Commerce through Airwallex's Airi, one credential bound to one purchase and, above the CFO's limit, to the CFO's Face ID.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![The track: Visa Intelligent Commerce through Airwallex's Airi](https://img.shields.io/badge/track-Visa_Intelligent_Commerce_via_Airi-007f78?style=flat-square&labelColor=0b1c2c)](#what-ran)&nbsp;[![1 paid in the 14 Nov run, 6 paid across 4 Visa runs](https://img.shields.io/badge/Visa_runs-1_paid_on_14_Nov_%C2%B7_6_across_4_runs-007f78?style=flat-square&labelColor=0b1c2c)](runs/2026-11-14-vic-5.md)&nbsp;[![Airwallex sandbox, Airi's test card](https://img.shields.io/badge/Airwallex-sandbox_%C2%B7_Airi_test_card-007f78?style=flat-square&labelColor=0b1c2c)](runs/2026-11-14-vic-5.md)&nbsp;[![The credential reused or for another amount: refused by Purser before any Airwallex call](https://img.shields.io/badge/reuse%2C_another_amount-refused_by_Purser-46596a?style=flat-square&labelColor=0b1c2c)](#what-visa-asks-and-how-purser-meets-it)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[What ran](#what-ran) · [What Visa asks](#what-visa-asks-and-how-purser-meets-it) · [Agent identity and TAP](#agent-identity-and-visa-tap)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/visa-award-dark.svg"><img src="assets/pages/visa-award-light.svg" alt="One Visa credential, one purchase: the agent asks, the CFO signs the exact terms with Face ID above EUR 20.00, Airi's mandate carries the hash, one tap pays; the same credential again is refused by Purser; Airwallex sandbox, test card (animated)" width="100%"></picture>

Moved from the [README](../README.md) on 15 November, to keep it short.

### What ran

Visa Intelligent Commerce through Airwallex's Airi: an agent pays with a Visa credential Purser binds to one purchase; reuse and a higher amount are left to the integrator in the sandbox ([vic-3](runs/2026-11-12-vic-3.md)), and Purser enforces it ([vic-4](runs/2026-11-13-vic-4.md)); within the CFO's limit on its own and above it only after the CFO's passkey.

- **Runs:** Live in the Airwallex sandbox with a test card on 7 November (a scripted run, no Claude call; [first run](runs/2026-11-07-vic-1.md)), 12, 13 and 14 November: 1 paid in the 14 Nov run (6 paid across 4 Visa runs).
- **The 14 Nov run is the whole story in one record:** the agent asks, Purser waits for the CFO's Face ID on the exact terms, Airi's mandate carries that hash, one tap in Airi, paid; then the same credential, for another amount and a second time, refused by Purser before any Airwallex call ([latest run](runs/2026-11-14-vic-5.md); [13 Nov](runs/2026-11-13-vic-4.md)).
- **To run it:** the runner with `KIT11_AIRI_RAIL=on`, the Airwallex sandbox keys and Airi's test card; `npm run airi:vic-5 -- --dry` runs the flow on stand-ins, with no network.
- **Test money only.**

### What Visa asks, and how Purser meets it

What Visa Intelligent Commerce asks for, in Visa's developer docs (read 14 November; [sources](plans/visa-1114.md)), and how Purser meets it in these runs:

- **Payment credential:** Purser binds Airi's credential to one purchase (another amount: `PURSER_CREDENTIAL_AMOUNT_MISMATCH`; a second use: `PURSER_CREDENTIAL_ALREADY_USED`; before any Airwallex call); Airi's credential, not a Visa agentic token.
- **Consumer authentication:** above the CFO's limit, the CFO's passkey (Face ID) signs the SHA-256 of the exact terms, read back from Airi's mandate and Airwallex's PaymentIntent; Purser's passkey, not a Visa Payment Passkey.
- **Intent, consent and limits:** the CFO's limits in Purser's code (the agent alone up to EUR 20.00, 3 a day; a hard cap; an allowlist of merchants), each step in Purser's hash-chained audit log.

### Agent identity and Visa TAP

**Agent identity:** not done in the Airi runs. Visa TAP is an extra, not part of the entry. A separate run on 2 November signed the agent's checkout and Visa's reference verifier accepted it, against a self-hosted reference registry with a test key ([record](runs/visa-tap-live-2026-11-02.json)).
