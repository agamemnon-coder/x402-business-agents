<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Who does what

**Claude's agents propose, Purser's code checks, only the CFO's passkey approves, and sandbox and testnet rails move the money.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Claude: Haiku, Sonnet and Opus](https://img.shields.io/badge/Claude-Haiku_%C2%B7_Sonnet_%C2%B7_Opus-007f78?style=flat-square&labelColor=0b1c2c)](#claude-by-anthropic)&nbsp;[![Approve: the CFO's passkey only](https://img.shields.io/badge/approve-the_CFO's_passkey_only-007f78?style=flat-square&labelColor=0b1c2c)](#face-id-and-passkeys)&nbsp;[![T:0: 95 journal entries, read back](https://img.shields.io/badge/T%3A0-95_entries%2C_read_back-007f78?style=flat-square&labelColor=0b1c2c)](runs/2026-11-10-t0-journal-sandbox.md)&nbsp;[![Money: test only, sandbox and testnet](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#the-rails)&nbsp;[![No endorsement implied](https://img.shields.io/badge/endorsement-none_implied-46596a?style=flat-square&labelColor=0b1c2c)](assets/logos/SOURCES.md)

[Built by](#built-by) · [The rails](#the-rails) · [Claude](#claude-by-anthropic) · [Face ID](#face-id-and-passkeys) · [Cloudflare](#cloudflare)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/who-does-what-dark.svg"><img src="assets/pages/who-does-what-light.svg" alt="Who does what, in four layers: Claude agents propose, Purser checks in code, the CFO signs the exact terms with Face ID, and the rails move test money: Airwallex, Alta, Visa via Airi, T:0 and Cloudflare (animated)" width="100%"></picture>

Moved from the [README](../README.md) on 15 November, to keep it short.

<img src="assets/logos/built-with.png" alt="Built with Airwallex, Alta and Claude" height="40"> official files, unmodified, each on its own white tile; Visa and Cloudflare named in text. No endorsement implied ([sources](assets/logos/SOURCES.md))

## Built by

- **Built by Max Geurtsen** (Claude by Anthropic as the developer, directed and reviewed by Max): Purser itself: the CFO's policy and limits, the approval flow (Face ID on the exact terms,
  four eyes), the agents' tools and prompts, the relay and the site, the hash-chained audit log, the books, the tests.

## The rails

Each is labelled as what it is: sandbox or testnet, test money only.

- **Airwallex (sandbox):** the agents' cards and card limits, FX, the SWIFT euro payout, webhooks; its own approval
  workflow as a second lock. [/airwallex](https://kit11.max-31b.workers.dev/airwallex)
- **Alta (testnet):** the on-chain mandates and the agents' payments; it refuses what is over a mandate, and a passkey
  account changes a limit only when two owners sign. [/alta](https://kit11.max-31b.workers.dev/alta)
- **Visa Intelligent Commerce via Airwallex's Airi (sandbox, test card):** an agent pays with a Visa credential Purser binds to one purchase (the sandbox did not refuse a reuse or a higher amount, Purser did: [vic-3](runs/2026-11-12-vic-3.md), [vic-4](runs/2026-11-13-vic-4.md)). This is
  the work entered for the Visa Award (Visa confirmed on 7 Nov that the VIC run counts). The Visa TAP work is an extra:
  Visa said on 5 Nov that TAP is not eligible tooling for this hackathon ([rules](rules.md)). [/visa](https://kit11.max-31b.workers.dev/visa)
- **T:0 (shared sandbox entity):** a general ledger outside Purser. On 10 Nov the main run's books went in as 95 journal entries, debits equal to credits ([record](runs/2026-11-10-t0-journal-sandbox.md)); read back on 14 Nov, T:0 agrees: every account to the cent, plus the entry count. [/t0](https://kit11.max-31b.workers.dev/t0)

## Claude by Anthropic

Two sets of agents, and code enforces the limits for both:

- **Claude by Anthropic, Kit 11:** the agents pay for the company's own running costs (cards, x402
  on Alta), the three agents' decisions: Sourcing on Claude Haiku, Support on Claude Sonnet, Treasury on Claude Opus.
- **Claude by Anthropic, payables:** the agents handle supplier invoices (Home, /try, Purser Cloud): the Reader reads an invoice, the Checker
  checks it, the Coder books account and VAT, the Payer proposes the payment; code enforces the limits and the CFO
  signs with a passkey (Face ID on iPhone). [/claude](https://kit11.max-31b.workers.dev/claude)

## Face ID and passkeys

- **Face ID and passkeys (WebAuthn on the CFO's phone):** the CFO's passkey (unlocked with Face ID on an iPhone; Purser asks for no attestation, so it cannot tell which authenticator was used) signs the hash of
  the exact terms.

## Cloudflare

- **Cloudflare:** Workers and Durable Objects run the relay, the site and Purser Cloud's engine (one object per company).
