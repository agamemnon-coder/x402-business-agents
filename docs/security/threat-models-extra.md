# Beyond STRIDE: LINDDUN, attack trees and misuse cases (P01-003)

STRIDE is in [security.md](../security.md). This page adds privacy threats (LINDDUN), the top attack trees and the
misuse cases each test answers.

## LINDDUN (privacy)

| Threat | Where it could happen | Control |
|---|---|---|
| Linking | A supplier's IBAN across companies | IBANs stored per tenant, by hash and last four where shown; no cross-tenant query |
| Identifying | Pilot request name and e-mail | Kept 12 months, only the owner reads it, never logged ([data inventory](../privacy/data-inventory.md)) |
| Non-repudiation (unwanted) | An approver's signature binds them | Intended for money; disclosed in the privacy notice |
| Detecting | Audit log shows who approved | Visible to the company's own owners only |
| Data disclosure | Invoice text to a model | Prompts minimised; no account numbers to a model beyond need |
| Data disclosure | Alerts to Slack, Teams, ntfy, WhatsApp, e-mail; a company's export | One data-loss rule per channel (`src/lib/dlp.ts`, P15-011): an alert carries no credential, full account, card number, address or phone; every message as a whole passes the rule again where it leaves (e-mail, WhatsApp, chat, ntfy, the company's webhook; `OUTBOUND_SITES` names every place in the Worker that sends, and `test/dlp-outbound.test.ts` fails on one that is not named); an export no credential or card number in the free-text columns no hash covers (`EXPORT_DLP_COLUMNS`); the audit rows, ledger entries and hashed bodies leave byte for byte, since the export is the backup a restore re-checks, and a staged export's manifest names the columns that still hold a card number or a credential (`data_loss_check`; never the value) (`test/dlp.test.ts`, `test/cloud-restore.test.ts`) |
| Unawareness | Pilot user not knowing what is kept | [Privacy notice](../privacy/where-data-is-processed.md), the pilot guide |
| Non-compliance | Retention beyond need | [retention](../compliance/retention.md), erasure log, backups age out |

## Attack trees (goal: money to the wrong account)

1. **Change the payee** → fake invoice with a new IBAN → held: new account needs a call-back on a known contact.
2. **Change the amount after approval** → tamper terms → refused: execution guard re-checks SHA-256 of the terms.
3. **Approve without the CFO** → steal a session → refused: approval needs the passkey, not the session.
   → steal the passkey → limited: four eyes above EUR 10,000, the PQ leg where bound, revoke.
4. **Pay twice** → retry after an ambiguous answer → refused: SUBMITTING row, derived request id, adopt-only.
5. **Inject through the model** → instruction in an invoice → refused: invoice text is data, the agent only proposes.

## Misuse cases → tests

| Misuse | Test |
|---|---|
| One cent changed after signing | `test/*one-cent*`, `src/fuzz/untrustedParsers.ts` (terms-one-cent) |
| Webhook says "paid" | webhook tests: status read from the bank, not the body |
| Other company's data | `test/cloud-tenancy.test.ts` |
| Replayed approval | WebAuthn replay tests |
