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

Everything else is Purser as it is for any company: the agents read and propose, code checks every proposal, and above
the CFO's limit only the CFO's passkey (Face ID) over the exact terms pays.

## Not in this part

The Pilot tab, the 25/50/75/100 pop-ups, the welcome, reports and feedback are part 2 (issue #591). Alta testnet and
the Visa sandbox as pilot rails are follow-ups.
