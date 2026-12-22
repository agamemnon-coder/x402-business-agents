<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Enterprise

**What a finance team gets beyond the demo, each with where to check it; test money today.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Tests: from assets/test-summary.json](https://img.shields.io/badge/tests%2C_last_full_run-15726_passing-007f78?style=flat-square&labelColor=0b1c2c)](assets/test-summary.json)&nbsp;[![Approval alerts: built and tested with stand-ins, not sent live yet](https://img.shields.io/badge/approval_alerts-built_%C2%B7_not_sent_live_yet-46596a?style=flat-square&labelColor=0b1c2c)](cloud.md#approval-alerts)&nbsp;[![An alert never carries anything that approves](https://img.shields.io/badge/an_alert-never_approves-007f78?style=flat-square&labelColor=0b1c2c)](cloud.md#approval-alerts)&nbsp;[![Purser Cloud: a public test preview](https://img.shields.io/badge/Purser_Cloud-test_preview_%C2%B7_Try_as_guest-007f78?style=flat-square&labelColor=0b1c2c)](https://purser-try.max-31b.workers.dev/)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../README.md#built-with)

[Purser Cloud](cloud.md) · [Approval alerts](cloud.md#approval-alerts) · [Zero trust](security.md#zero-trust-layer-by-layer) · [Connect any AI](connect-any-ai.md) · [Before real money](go-live.md)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/enterprise-dark.svg"><img src="assets/pages/enterprise-light.svg" alt="What a finance team gets: your AI over MCP reads and proposes, a company in Purser Cloud with its console and agents checked by code, the CFO's passkey approves; approval alerts never approve (animated)" width="100%"></picture>

Moved from the [README](../README.md) on 15 November, to keep it short.

What a finance team gets beyond the demo; test money today, each with where to check it.

```mermaid
flowchart LR
  subgraph CO["A company in Purser Cloud"]
    CON["The console<br/>Overview, Money, Agents,<br/>Rails, Security"]
    AG["Agents<br/>a fixed set of tools, checked by code"]
  end
  AI["Your AI<br/>MCP: read, and propose"] --> CO
  AG --> CFO["The CFO's passkey<br/>step-up on sensitive settings"]
  CO -. "e-mail, Slack, Teams<br/>never approve" .-> CFO
  classDef sourcing fill:#6099f4,stroke:#356fcd,color:#ffffff
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  class AI sourcing
  class AG,CFO purser
  class CON ok
```

- **Purser Cloud:** a console per company in five groups, Overview, Money (invoices, receivables, cash and FX, transactions, books), Agents (with Tokenisation), Connected and Settings; a public test preview where *Try as guest* opens a demo company read-only ([purser-try.max-31b.workers.dev](https://purser-try.max-31b.workers.dev/), [docs/cloud.md](cloud.md)).
- **Approval alerts:** e-mail, Slack and Teams tell the CFO a payment waits; an alert never carries anything that approves. Built and tested with stand-ins, not sent live yet: e-mail needs an e-mail provider's key, Slack and Teams the company's own incoming webhook ([docs/cloud.md](cloud.md#approval-alerts)).
- **Zero trust and step-up:** agents act only through a fixed set of tools that code checks; sensitive console settings ask for a fresh passkey check ([docs/security.md](security.md#zero-trust-layer-by-layer), [cloud/src/stepUp.ts](../cloud/src/stepUp.ts)).
- **Security contact:** [security.txt](https://kit11.max-31b.workers.dev/.well-known/security.txt) and [SECURITY.md](../SECURITY.md); the layers a payment must pass on [/security](https://kit11.max-31b.workers.dev/security).
- **MCP connector:** 15 read tools, and 2 more for a token made to propose: `propose_invoice_payment` files an invoice's payment for the CFO, `payment_proposal` shows where it stands; none approves; listed in the MCP Registry as `io.github.agamemnon-coder/purser`, described in [`server.json`](../server.json) ([MCP](mcp.md#the-mcp-registry), [Connect any AI](connect-any-ai.md)).
- **Tests:** the suite's count is written from its last full run by `npm run test-count` ([summary](assets/test-summary.json), [the line below](../README.md#verify-it-yourself-in-3-commands)); CI runs it on every push.
