# The pilot sandbox

Part 1 of the pilot programme (10 Dec 2026). A pilot company runs Purser Cloud on **test money**, with realistic
invoices Purser generates for it, so it can try everything before a single real invoice goes in. The full reference is
in [cloud.md, Sandbox mode](../cloud.md#sandbox-mode-the-pilot-sandbox); this page is the short version.

## What a pilot company is

- **A sandbox, set when the platform makes it, never left.** The platform owner makes it with `pilot: true`
  (`POST /v1/admin/tenants`). The company itself cannot switch it off. Moving to real money is a new company.
- **Visible everywhere.** A SANDBOX banner on every page of the console; a SANDBOX · TEST MONEY watermark on every
  generated PDF; `GET /v1/me` and `GET /v1/sandbox` say so.
- **Test IBANs only.** Only the published example IBANs on `GET /v1/sandbox` are taken (`src/config/testIbans.ts`).
  A typed real IBAN is refused before anything is filed; an uploaded or mailed invoice with one is blocked and never paid.
- **Never a live account or key.** Connecting an Airwallex or Moneybird account, opening an Airwallex account through
  Purser, a runner's binding or token, and a runner's push are refused (403 `sandbox_live_refused`).
- **Test money, under its own caps.** Payments run on Purser's test-money engine: the stand-in bank, or Purser's shared
  Airwallex sandbox through kit11's gateway (never with keys of the pilot's own). Each pilot has caps the platform owner
  sets: EUR 5,000 a payment, EUR 20,000 a day, EUR 100,000 a month and EUR 250,000 in all (its balance), so no pilot
  drains the sandbox's shared test balance. Over a cap the payment is refused with the reason and nothing is sent.
- **Fair use.** 100 invoices a month, whatever way they come in (generated, typed, uploaded, mailed or sent by the
  company's own AI). The 101st is refused; `GET /v1/usage` gives the numbers for the meter.

## Invoices to try it with

- **Scenario packs.** `POST /v1/sandbox/generate { pack, n, seed? }` puts realistic test invoices in the company's
  inbox: `mixed` (a normal week with some fraud), `fraud_week` (every fraud scenario) or `month_end` (many lines,
  credit notes, foreign currency). The same seed gives the same invoices, so a run can be repeated exactly.
- **What they are.** Fictitious suppliers (SaaS, freight, cleaning, hardware, consultants, utilities) from the
  Netherlands, Germany, Austria, Belgium, France, Ireland and the UK, each in its own language and layout, with real VAT
  cases (21%, 9%, 0%, reverse charge, intra-EU, outside the EU), credit notes, several lines, GBP and USD. Each arrives
  as a PDF watermarked SANDBOX · TEST MONEY, mostly in the supplier's e-mail.
- **The fraud in them.** A changed IBAN, a lookalike supplier, a duplicate under a new number, an inflated total, and
  an "urgent, pay today" e-mail from a spoofed sender. Purser's own checks hold each one; none of them can be paid.
- **Your own.** The console's Sandbox page (the link in the SANDBOX banner) has a form to type an invoice in
  (supplier, lines, amounts, an IBAN from the test list) and an upload for your own PDF. Both go into the same inbox as
  e-mail, and the same checks decide.
- **Reset.** One click (`POST /v1/sandbox/reset`, an owner with Face ID) archives the invoices not yet paid, so the
  inbox is empty again. It is refused while any payment is still moving, and it never deletes a payment, an approval
  key or the audit trail. The month's invoice count and the test money already moved are kept.

## Bring your own AI

An owner makes a submit-only token (Connect your AI, "Submit test invoices only"). With it, ChatGPT (as an MCP
connector, or a custom GPT's OpenAPI action from `/v1/ai/openapi.json`), Claude or any MCP client sends the company
test invoices with `submit_invoice`, and reads how one stands with `get_invoice`. It goes through the same inbox and
checks as everything else, counts against the month's invoices, is limited to 20 a minute, and can never propose,
approve or pay. How to connect each client: [mcp.md](../mcp.md#a-sandbox-companys-own-ai-submit_invoice).

Everything else is Purser as it is for any company: the agents read and propose, code checks every proposal, and above
the CFO's limit only the CFO's passkey (Face ID) over the exact terms pays.

## Not in this part

The Pilot tab, the 25/50/75/100 pop-ups, the welcome and reports are part 2 (issue #591). Feedback is built
(`POST /v1/feedback`, the console's Feedback card), and so is the onboarding progress (`GET /v1/pilot/progress`). Alta testnet and
the Visa sandbox as pilot rails are follow-ups.
