# Visma eAccounting

**Label: built, not tested live.** Built from the vendor's OpenAPI file for API v2 and its guides
(`developer.vismaonline.com`, read 24 December 2026). It ran only against a stand-in (`test/fakes/visma.ts`), which checks
each request against that file. The vendor is now called Spiris; whether it still sells to new Dutch customers is not
confirmed.

## What it does

Reads the accounts, suppliers and open bills. Writes a bill and a journal entry **as drafts** (Purser always tells Visma
not to post by itself), and reads the bill back. Your bookkeeper books them.

- A payment has no draft. Purser records it only on a bill your bookkeeper has booked, for exactly what is open.
- Visma has no mark for a payment: a bill with nothing open counts as paid, also when your bookkeeper paid or credited it.
- Credit notes are not sent, and a supplier's account number is not sent: a person enters those.
- An account number read there never makes a payee: [what holds for every package](books.md#what-holds-for-every-package).

## Connect

1. Ask Visma for an app (client id and secret) and approve it once for your company, which gives a refresh token.
2. Set `ERP_VISMA_CLIENT_ID`, `ERP_VISMA_CLIENT_SECRET`, `ERP_VISMA_REFRESH_TOKEN` and the settings
   `npm run erp -- list` names, on the computer that runs Purser.
3. `npm run erp -- sync --connector visma --dry-run` shows the requests and sends nothing. Then `--live`, in Visma's
   Dutch sandbox first.

## To prove in the sandbox first

Whether a draft bill wants more rows than the costs (VAT and creditor), and which fields a search accepts.

**To sign up for:** a developer registration at Visma; keys for real companies go through its support.
