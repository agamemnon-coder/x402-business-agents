<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Log retention and data lifecycle

**How long each kind of record on the runner's ledger is kept by default, how to check it, and how records leave.**

[![Version 1.0](https://img.shields.io/badge/version-1.0-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Review by 2027-05-26](https://img.shields.io/badge/review_by-2027--05--26-46596a?style=flat-square&labelColor=0b1c2c)](#document-control)&nbsp;[![Check: reports, never deletes](https://img.shields.io/badge/check-reports%2C_never_deletes-007f78?style=flat-square&labelColor=0b1c2c)](#check-it)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](#document-control)

[Lifecycle](#the-lifecycle) · [Periods](#the-periods) · [Check it](#check-it) · [How records leave](#how-records-leave) · [Cloud](#purser-cloud)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer; in a deployment, the controller ([ai-policy.md](ai-policy.md#roles)) | 1.0 | 26 November 2026 | 26 May 2027 |

> [!IMPORTANT]
> **Test money / sandbox; adopt and adapt before production.** The periods below are defaults. The books follow the
> seven years [docs/privacy/retention.md](../privacy/retention.md) gives (Article 2:10 BW, Article 52 AWR, to 31 December of
> the seventh year), which is longer than the six months the EU AI Act asks logs to be kept at least (Arts. 19(1) and
> 26(6)). A deploying business confirms them with its adviser; not legal advice.

## The lifecycle

```mermaid
stateDiagram-v2
  [*] --> Written: an audit row, an invoice, an approval
  Written --> Kept: hash-chained, append-only
  Kept --> Exported: audit pack, compliance evidence
  Kept --> Past: older than its period
  Past --> Reported: npm run retention -- --check
  Reported --> Archived: the deployer's procedure
  Archived --> [*]
```

## The periods

The table is [`src/compliance/retention.ts`](../../src/compliance/retention.ts) `RETENTION`, which the check reads;
`test/compliance-retention.test.ts` holds this page to it, and each table and level to
[data-classification.md](../security/data-classification.md).

<!-- retention:start -->
| Table | What it holds | Level | Kept for | Then | Basis |
|---|---|---|---|---|---|
| `audit_log` (by `ts`) | The hash-chained audit log: every decision, refusal and approval | Restricted | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `ledger_entries` (by `created_at`) | The double-entry ledger | Restricted | 7 years, to 31 December | kept whole: archived by procedure | bookkeeping: Article 2:10 BW, Article 52 AWR (docs/privacy/retention.md) |
| `proposals` (by `created_at`) | Proposals with their exact terms | Restricted | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `approvals` (by `created_at`) | Approvals: who, how, which terms hash | Restricted | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `passkey_assertions` (by `verified_at`) | The stored passkey signatures behind approvals | Restricted | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `cosignatures` (by `created_at`) | First signatures of two-person approvals | Restricted | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `policy_versions` (by `created_at`) | Every version of the CFO policy, hashed | Internal | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `ap_invoices` (by `received_at`) | Supplier invoices as read | Restricted | 7 years, to 31 December | kept whole: archived by procedure | bookkeeping: Article 2:10 BW, Article 52 AWR (docs/privacy/retention.md) |
| `ap_documents` (by `received_at`) | The invoice documents as received | Restricted | 7 years, to 31 December | kept whole: archived by procedure | bookkeeping: Article 2:10 BW, Article 52 AWR (docs/privacy/retention.md) |
| `card_transactions` (by `recorded_at`) | The agents' card transactions | Restricted | 7 years, to 31 December | kept whole: archived by procedure | bookkeeping: Article 2:10 BW, Article 52 AWR (docs/privacy/retention.md) |
| `card_money_events` (by `recorded_at`) | What became of each card charge: settled, released, refunded, charged back | Restricted | 7 years, to 31 December | kept whole: archived by procedure | bookkeeping: Article 2:10 BW, Article 52 AWR (docs/privacy/retention.md) |
| `card_disputes` (by `updated_at`) | Disputes with a merchant about a card charge | Restricted | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `airwallex_events` (by `received_at`) | Airwallex webhooks, after their signature verified | Restricted | 7 years, to 31 December | kept whole: archived by procedure | evidence for a payment's decision, kept with the books; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6) |
| `payee_changes` (by `created_at`) | Changes of a supplier's bank details and their checks | Restricted | 7 years, to 31 December | kept whole: archived by procedure | bookkeeping: Article 2:10 BW, Article 52 AWR (docs/privacy/retention.md) |
| `agent_messages` (by `created_at`) | Messages between the agents (may quote invoice data) | Restricted | 1 year | deleted (`--apply`) | proposed default: not bookkeeping; a year to investigate an incident |
| `balance_snapshots` (by `taken_at`) | The runner's balance snapshots | Restricted | 1 year | kept whole: archived by procedure | proposed default: operational; kept whole (money-path review, 5 Dec): the books' opening balances read the first snapshot (src/accounting/books.ts openingLines) |
| `passkey_pending` (by `created_at`) | Passkeys waiting for their fingerprint to be confirmed | Restricted | 1 day | deleted (`--apply`) | short-lived: an enrolment window lasts minutes |
| `tap_nonces` (by `seen_at`) | Nonces of signed agent requests (replay protection) | Internal | 1 day | deleted (`--apply`) | short-lived: a nonce is checked within minutes |
| `audit_blobs` (by `created_at`) | Free text sealed beside the audit chain (an agent's words, a person's message); the chain keeps its hash | Secret | 1 year | crypto-shredded (`--apply`) | proposed default (5 Dec): as the agents' messages; longer than the 6 months of EU AI Act Arts. 19(1) and 26(6); crypto-shredded, the chain still verifies |
<!-- retention:end -->

## Check it

```sh
npm run retention -- --check                          # now
npm run retention -- --check --now 2034-01-01T00:00:00Z   # as it will stand on a later day
```

It opens the ledger (`KIT11_DB`) read-only, prints each kind of record with its rows and how many are past their
period (and the oldest), and exits 1 when any are, so a scheduled job can alert. **The check never deletes anything.**

## Apply it (5 December, control D3)

```sh
npm run backup:offsite -- ledger --to <owner.pub>      # first: a sealed copy at the second location
npm run retention -- --apply --by "<who>" --reason "<why>"
```

It carries out the table's **Then** column for the rows past their period, in code
([`retentionApply`](../../src/compliance/retention.ts)): operational rows that no chain covers are deleted (one
transaction); free text sealed beside the audit chain is crypto-shredded one blob at a time through the erasable-blob
design ([`eraseAuditText`](../../src/audit/erasable.ts)): key and blob destroyed, each erasure an audit row naming only
hashes, the chain untouched and still verifying; the books and the evidence are not touched. One `retention.applied`
audit row records who, why, the counts and the cutoffs. It runs as of the clock (`--now` is refused with `--apply`, and a time later than the clock), keeps a TAP nonce at least its window plus the skew, and keeps the balance snapshots the books open from. It refuses a ledger whose audit chain does not verify (nothing
is deleted from evidence that may have been changed), a run without a person and a reason, and a run with nothing past
its period. `test/retention-apply.test.ts` holds each of these.

## How records leave

- **The audit log and the ledger leave whole, never row by row.** The database refuses an edit or a delete of an audit
  row, and taking out one row would break the hash chain that proves nothing was changed. A deploying business archives
  a closed period as its signed audit pack and compliance evidence (both verify offline), keeps the archive for its
  period, and starts a new ledger whose chain links to the archived head. That procedure is **not built**: the check
  reports, and the step after it is the deployer's ([controls.md](controls.md), EU AI Act Art. 12(1)).
- **Free text beside the chain.** Since 2 December an agent's own words and a person's own message in a new audit row
  are sealed beside the chain, and the row carries only their hash; `npm run audit:erase` destroys the key and the
  text and the chain still verifies ([crypto-shredding.md](../privacy/crypto-shredding.md)). Rows written before keep
  their text on the chain and leave whole, as above.
- **Short-lived records** (passkeys waiting for confirmation, nonces) have no use after a day; the check shows any
  that are left, for the deployer to clear.
- **Personal data around the books** (a person's name, e-mail, passkeys) is minimised at once in Purser Cloud on
  erasure or offboarding, not after seven years ([gdpr.md](gdpr.md#data-subjects-rights)).

## Purser Cloud

Purser Cloud has its own rules, applied by its daily job (`cloud/src/privacy.ts`): the books while the company uses
Purser, then 30 days after it leaves, or seven years only on its recorded instruction to archive (30 November); the security
log a year, sessions a day past expiry, exports a day: [docs/privacy/retention.md](../privacy/retention.md).

## Erased data in backups (P15-019)

When a person or a company is erased, the live database and files lose it at once. Copies made before the erasure
survive only in backups ([backup-and-restore](../ops/backup-and-restore.md)): D1 Time Travel keeps up to 30 days. Once the
nightly backup job is switched on there is also a sealed off-site copy. Purser's code never deletes it: it ends only by an
expiry rule on the store that the owner picks, and none is recorded yet. They are never restored into the live service except to recover from a
disaster; if that happens, every erasure since the backup is re-applied from the erasure log before the service opens.
After D1's 30 days nothing of the erased data remains at Cloudflare; an off-site copy can still hold it, sealed, until it is deleted there.
