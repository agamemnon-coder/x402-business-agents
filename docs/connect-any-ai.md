<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Connect any AI

**Claude, ChatGPT, Cursor, VS Code or any MCP client: it reads the books and proposes, and it can never approve or pay.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![MCP 2026-07-28, back to 2024-11-05](https://img.shields.io/badge/MCP-2026--07--28_%C2%B7_back_to_2024--11--05-007f78?style=flat-square&labelColor=0b1c2c)](mcp.md#connect)&nbsp;[![Tools: 15 read, 2 propose](https://img.shields.io/badge/tools-15_read_%C2%B7_2_propose-007f78?style=flat-square&labelColor=0b1c2c)](mcp.md#tools)&nbsp;[![Prompts: 5](https://img.shields.io/badge/prompts-5-007f78?style=flat-square&labelColor=0b1c2c)](#ask-it-anything-about-the-books)&nbsp;[![Approve or pay: never, for any token](https://img.shields.io/badge/approve_or_pay-never%2C_for_any_token-007f78?style=flat-square&labelColor=0b1c2c)](mcp.md#the-safety-model)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#ask-it-anything-about-the-books)

[Ask it anything](#ask-it-anything-about-the-books) · [MCP reference](mcp.md) · [Every integration](integrations/README.md)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/docs/ai-flow-dark.svg"><img src="assets/docs/ai-flow-light.svg" alt="From AI request to payment in five steps: connect with OAuth, the AI proposes, Purser checks in code, the CFO signs with Face ID, the rail pays once; on a timeout Purser looks the request_id up and never pays twice (animated)" width="100%"></picture>

Moved from the [README](../README.md) on 15 November, to keep it short.

Use your own AI assistant with a Purser company: Claude (claude.ai, the Claude apps, Claude Code), ChatGPT, Cursor, VS Code's agent mode, Gemini CLI, Windsurf, or any client that speaks MCP to a remote server. It reads the books and can propose an invoice's payment; **it can never approve or pay**: every payment still needs the CFO's passkey over the exact terms.

**For developers:** one remote MCP server at `/mcp` with 15 read tools, resources and prompts, for Claude, ChatGPT, Microsoft Copilot, GitHub Copilot, Le Chat, Cursor, VS Code, Gemini CLI, Windsurf and any MCP client. A client signs in with OAuth 2.1 or sends a connector token.

1. In Purser Cloud, Connections, Connect your AI: make a connector token (only an owner signed in with a passkey can).
2. In your AI, add the remote MCP server `https://purser-try.max-31b.workers.dev/mcp` (in Claude Code: `/plugin marketplace add agamemnon-coder/x402-business-agents` and `/plugin install purser@purser`).
3. Sign in with your token, or choose the demo company: its public, read-only token is `purser-demo-read-only` (made-up data from a simulated month, test money; it can propose nothing).

Purser shows with its own icon and offers five ready-made prompts: *CFO weekly brief*, *What needs my Face ID?*, *Explain this invoice*, *Explain this payment* and *Cash outlook*. Checked on 14 November 2026, 14:44 UTC: `tools/list` on that address with the demo token answers HTTP 200 with 14 read tools, each marked read-only (on 13 November, 06:57 UTC, the version deployed then answered 7); on 13 November the owner added it in the Claude iOS app (as the owner states it). Checked again on 1 December 2026, 11:01 UTC: 15 read tools, each marked read-only, from server version 1.6.0 (the fifteenth, `route_money_out`, was added on 27 November). The other clients are listed from their own documentation and have not been tried live against a deployed cloud. Every client's steps and every tool: [docs/connect-claude.md](connect-claude.md); every tool's annotations, the error codes and the safety model: [docs/mcp.md](mcp.md).

Since 13 November, and live on that address: the server speaks MCP 2026-07-28 as well as the older revisions, with read tools for cash and its projection, what waits for approval, the CFO's policy in plain words, spend by agent or supplier, VAT, a payment's audit trail and one payment explained (14 then, 15 since `route_money_out`), the books as resources, sign-in by Client ID Metadata Document for ChatGPT and Claude, and a page per client at `/connect-ai` with one-click links for Cursor and VS Code. Checked with the MCP Inspector against a local cloud; ChatGPT, Cursor, VS Code, Gemini CLI and Windsurf are described from their own documentation. Connections to other systems, read or export only (signed webhooks, Slack and Teams message formats, Xero, QuickBooks and Exact CSV, the read API's OpenAPI), each labelled live or format export: [docs/connections.md](connections.md).

## Ask it anything about the books

What to ask, and the tool or prompt that answers (demo company: made-up data, test money):

| Ask | Answered by |
|---|---|
| "What needs my Face ID this week?" | `needs_face_id` prompt, `pending_approvals` |
| "Give me the CFO weekly brief" | `cfo_weekly_brief` prompt |
| "Why was invoice AP-0404 held?" | `get_invoice`, `explain_payment` |
| "How much cash do we have, and what goes out in 30 days?" | `cash_position`, `cash_outlook` prompt |
| "Spend by supplier this month" | `spend_breakdown` |
| "Prepare the payment for this invoice" | `propose_invoice_payment` (a token made to propose): filed for the CFO |
| "Pay it now" | `route_money_out`: says why it can't, and who can (the CFO, with Face ID) |

Coming, planned: agents from other companies carrying a portable mandate the CFO signed (an SD-JWT over RFC 9421 HTTP
signatures), and a native signer app ([roadmap-v2.md](roadmap-v2.md)).

Every other way in or out of Purser (the payment rails, the API and its webhooks, no-code tools, accounting, Peppol, chat), each with its label and a quickstart: [Connect Purser to anything](integrations/README.md).
