# Where the data is processed

> **An engineering inventory, not legal advice.** One row per store and per processor that holds or handles Purser's
> personal or financial data, with the location exactly as this repository documents it on 30 November 2026, and
> **not documented** where it does not. Nothing here is a contractual guarantee: no agreement with any of these
> providers is recorded ([document-status.md](document-status.md)). Test money only. `test/privacy-docs.test.ts` holds
> each location to the file it is read from.

| Store or processor | What it holds or receives | Location, as the repository documents it | Read from |
|---|---|---|---|
| **Cloudflare D1** (Purser Cloud's database: `purser-cloud`, and `purser-try` for the demo) | People and access, the bookkeeping, messages, exports and security records, the hands-on demo's data; and, while no R2 bucket is bound (both, since 10 December 2026), the documents too | `purser-cloud`: the EU jurisdiction (created on 10 December 2026 with `--jurisdiction eu`: stored and processed in the EU). `purser-try`: Western Europe, created with the location hint `--location weur` (no jurisdiction); the demo's Worker runs next to it (placement `aws:eu-central-1`) | [cloud/wrangler.jsonc](../../cloud/wrangler.jsonc), [cloud/wrangler.try.jsonc](../../cloud/wrangler.try.jsonc), [data-inventory.md](data-inventory.md#purser-cloud-the-database-d1) |
| **Cloudflare R2** (`purser-cloud-docs`, not bound yet) | When bound: Purser Cloud's documents (invoice PDFs, the e-mails that brought them and each engine's vault, under `t/<company>/`; staged exports under `exports/<company>/`). R2 is not enabled on the account (10 December 2026), so they live in D1 meanwhile | The EU jurisdiction, once created (`--jurisdiction eu`; /privacy refuses a bucket outside it) | [cloud/wrangler.jsonc](../../cloud/wrangler.jsonc), [data-inventory.md](data-inventory.md#subprocessors-the-code-calls) |
| **Cloudflare Durable Objects** (each company's engine, `CompanyEngine`; the relay's state, kit11) | The engine's own SQLite ledger with the bookkeeping and the approval passkeys; the relay's snapshot; the site's pilot requests (kit11's "pilot" instance, kept 12 months) | **Not documented** for the engines of companies made before 30 November and for the relay's state: "Durable Objects and logs not pinned" (no location hint or jurisdiction is set). A company made since then gets its engine in the EU jurisdiction (`ENGINE.jurisdiction("eu")`, recorded per company in D1 `engine_placements`; `ENGINE_JURISDICTION`, `eu` unless set to `global`); an older one keeps its object until it is moved, which is not done yet | [data-inventory.md](data-inventory.md#purser-cloud-each-companys-engine-durable-object), [cloud/wrangler.jsonc](../../cloud/wrangler.jsonc), [worker/wrangler.jsonc](../../worker/wrangler.jsonc) |
| **Cloudflare Workers Logs** | One line per request and per security event: the route's pattern, status, company and caller ids, the network (never a body, token or name); the site's Worker its own line (method, path, status, time; nothing of the visitor). No Worker keeps invocation logs (since 21 December 2026 for the site's) | **Not documented**: not pinned; kept for the period of the account's plan, at most 7 days by Cloudflare's documentation, which the owner is to confirm in the dashboard | [data-inventory.md](data-inventory.md#purser-cloud-logs), [owner-checklist.md](owner-checklist.md) (items 10 and 11) |
| **Anthropic** (Claude API) | Invoice text and documents to read, the agents' prompts; the security findings Sentinel Guard has it sort (the supplier, payment, agent or passkey they are about, never invoice text); on the public demo, a visitor's Ask Purser question and any file attached to it | United States | [data-inventory.md](data-inventory.md#subprocessors-the-code-calls), [transfers.md](../compliance/transfers.md#per-provider) |
| **Resend** (e-mail) | An approval alert's e-mail address and message (amount, payee, link), opt-in; only while its two settings are there, else Cloudflare sends (below the table) | United States | [data-inventory.md](data-inventory.md#subprocessors-the-code-calls), [transfers.md](../compliance/transfers.md#per-provider) |
| **Twilio** (WhatsApp) | An approval alert's phone number and message, opt-in | United States | [data-inventory.md](data-inventory.md#subprocessors-the-code-calls), [transfers.md](../compliance/transfers.md#per-provider) |
| **Airwallex** | Suppliers' names and bank details (beneficiaries), payouts, conversions; a company's account opening | **Not documented**: "Sandbox today"; "the production region is not documented in this repository" | [data-inventory.md](data-inventory.md#subprocessors-the-code-calls), [transfers.md](../compliance/transfers.md#per-provider) |

Purser Cloud's own e-mail goes out through Cloudflare's Email Sending (since 26 December 2026): the address, the subject
and the text. Where Cloudflare handles it is **not documented**, so it is not pinned to the EU
([data-inventory.md](data-inventory.md#purser-clouds-own-e-mail)).

Outside the EU: Anthropic, Resend and Twilio are in the United States. The transfer mechanism their own terms name is
recorded, read on 22 December 2026; no lawyer has read it yet, and which terms Purser's accounts are under is not confirmed
([transfers.md](../compliance/transfers.md); [owner-checklist.md](owner-checklist.md), item 5). The other
processors the code calls (the bookkeeping packages, sign-in providers, chat tools and Alta's public testnet) and their
locations are in the [data inventory](data-inventory.md#subprocessors-the-code-calls) and the
[third-party register](../compliance/third-parties.md).
