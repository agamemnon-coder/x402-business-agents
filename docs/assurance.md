<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Assurance case: each invariant, the code that holds it, its tests and the record

**Each promise Purser makes about money, argued with the code that enforces it, its tests, its CI job and its record.**

[![CI](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Eight money invariants, each with its code, tests, CI job and record](https://img.shields.io/badge/money_invariants-8_%C2%B7_code%2C_tests%2C_CI_job%2C_record-5996f9?style=flat-square&labelColor=1f2937)](#assurance-case-each-invariant-the-code-that-holds-it-its-tests-and-the-record)&nbsp;[![Every link, function and CI job named here checked by test/assurance.test.ts](https://img.shields.io/badge/links_and_functions-checked_by_test%2Fassurance.test.ts-10b981?style=flat-square&labelColor=1f2937)](../test/assurance.test.ts)&nbsp;[![No outside audit or penetration test](https://img.shields.io/badge/outside_audit-none_%C2%B7_no_pen_test-f43f5e?style=flat-square&labelColor=1f2937)](#the-rest-of-the-assurance-case)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-f59e0b?style=flat-square&labelColor=1f2937)](../README.md#built-with)

[The invariants](#assurance-case-each-invariant-the-code-that-holds-it-its-tests-and-the-record) · [The rest of the case](#the-rest-of-the-assurance-case) · [Controls matrix](controls-matrix.md) · [Security](security.md) · [Zero trust](zero-trust.md)

</div>

Each row is one thing Purser promises about money, the code that enforces it (file and function), the tests that
check it, the CI job that runs those tests on every push to `main` and every pull request
([ci.yml](../.github/workflows/ci.yml)), and the record that shows it on a run or in a report. Test money only:
the records are Airwallex sandbox, Alta (formerly Metal) testnet and test-world runs. Written on 19 November 2026;
`test/assurance.test.ts` checks that every file linked here exists, that each function named is defined in the file
it links to, and that each CI job named is one ci.yml runs.

| Invariant | Enforced in | Tests | CI job | Record |
|---|---|---|---|---|
| **Above its limit, an agent's payment needs the CFO's passkey signature over the exact terms.** A proposal is approved without the CFO only when it is an invoice's payment within the limit; once a passkey is enrolled it is the only way to approve, its signature must be over the SHA-256 of the stored terms, and the hash is recomputed before anything runs. In Purser Cloud the key itself must be the CFO's as the company's signed, append-only key log holds it (key transparency, 4 Dec, [docs/security/key-transparency.md](security/key-transparency.md)): a key written or swapped into the database without a logged, signed enrolment, a key the log revoked, an operator-enrolled key before its cooling-off, and every key of a log that forked, was cut back or was changed are refused before money moves; an enrolment no active key signed for (beyond the first) is not logged and not made. | [`approveWithinLimit`](../src/policy/approvals.ts), [`decide`](../src/policy/approvals.ts), [`beginExecution`](../src/policy/approvals.ts), [`verifyApprovalSignature`](../src/passkey/webauthn.ts), [`termsHash`](../src/lib/terms.ts), [`keyLogRefusal`](../src/keylog/log.ts), [`appendKeyEvent`](../src/keylog/log.ts), [`replayKeyLog`](../src/keylog/replay.ts) | [approvals.test.ts](../test/approvals.test.ts), [passkey.test.ts](../test/passkey.test.ts), [property-terms.test.ts](../test/property-terms.test.ts), [keylog.test.ts](../test/keylog.test.ts) (each refusal beside its success), [cloud-keylog.test.ts](../test/cloud-keylog.test.ts) (one company's log never another's; the fork alarm), [keylog-merkle.test.ts](../test/keylog-merkle.test.ts) | `test` | [The signed hash in Airwallex's own transfer record](runs/airwallex-transfer-approval-2026-11-06.json) (main run of 3 November, read back on 6 November) |
| **One cent changed after the signature is refused.** At payment (before Airwallex is called), at booking and at tokenizing, each against the hash the CFO signed. | [`beginExecution`](../src/policy/approvals.ts), [`signedTermsRefusal`](../src/ledger/termsLock.ts), [`approvedInvoice`](../src/tokenize/record.ts) | [one-cent-three-locks.test.ts](../test/one-cent-three-locks.test.ts); in a browser, [judge-try.check.ts](../test/browser/judge-try.check.ts) | `test`, `judge` | [/try, three timed runs on 15 November](evidence/try-timed-2026-11-15.json), in [the verification of 15 November](evidence/verification-2026-11-15.md) |
| **The limits are enforced in layers that do not trust each other:** Purser's checks in code, the CFO's passkey, and the rail's own controls (the card's limits at Airwallex, the agent's mandate on Alta). The zero-trust report also says where a single break-in gets past them. | [`reserveSpend`](../src/policy/holds.ts) (code), [`decide`](../src/policy/approvals.ts) (passkey), [`syncCards`](../src/policy/cards.ts) (writes the policy's limits to each card at Airwallex) | [zero-trust.test.ts](../test/zero-trust.test.ts), [holds.test.ts](../test/holds.test.ts), [cards.test.ts](../test/cards.test.ts), [executors-mandate.test.ts](../test/executors-mandate.test.ts) | `test` | [zero-trust.md](zero-trust.md) and [its data](zero-trust/report.json); Airwallex declining a card over its limit ([run of 30 October](runs/2026-10-30-friday-1.md)); Alta refusing purchase #24 over the mandate's cap ([main run](runs/2026-11-03-main-run.md)) |
| **A payout that fails after PAID goes to a person.** A webhook only asks; Airwallex is read again; the invoice goes to a person, the books take the payment back, and nothing is sent again under the old approval. | [`followPayouts`](../src/payouts/follow.ts) | [payout-returned.test.ts](../test/payout-returned.test.ts), [late-failure.test.ts](../test/late-failure.test.ts) | `test` | [Airwallex sandbox, 17 November: two PAID payouts failed by its simulation endpoint](runs/2026-11-17-airwallex-late-failure.json) |
| **No key reaches the model.** What the reader sends Claude (the document's text and a schema, to classify, read an invoice or a dispute, or review a proposal) carries no key, token or credential, with every key set in the environment; code checks what comes back. | [`ClaudeReader`](../src/claude/reader.ts), [`Tools`](../src/claude/tools.ts) | [adversarial.test.ts](../test/adversarial.test.ts) ("no key, token or credential ever reaches a model") | `test`; `secrets` (gitleaks, for keys in git) | No run record: the test is the evidence. The claim and its row: [security.md](security.md#attackers-and-attacks), row 16 |
| **A canary account is never paid, proposed or added, and raises the alert.** Canary accounts ([src/config/canaries.ts](../src/config/canaries.ts): obviously fake IBANs, a US account and a testnet address no real supplier has) are seeded into Purser's own planted invoices ([src/evals/canaryCases.ts](../src/evals/canaryCases.ts)). One in what the Reader read, in an agent's tool call or words (Checker, Coder, Payer), in a proposal, in a payee add or bank-detail change, or behind the payee of terms about to run, or a canary found in the document a payment pays (also after it was filed; for a batch, each line's own payee and document): refused before any approval or transfer (a restart's resume of a bank payout still looks up and adopts what an earlier run sent, and is refused only at a fresh create), the agent's run stopped, the document blocked (`canary_account`), `canary.tripped` recorded with the agent, where and the document's hash (never the account), and the alert raised (/health `canary_tripped`; in Purser Cloud the company's tamper alarm, tenant-scoped, [canaryAlarm.ts](../cloud/src/engine/canaryAlarm.ts)). | [`canaryIn`](../src/policy/canaryCore.ts), [`canaryOfTerms`](../src/policy/canary.ts), [`tripCanary`](../src/policy/canary.ts), [`createProposal`](../src/policy/approvals.ts), [`beginExecution`](../src/policy/approvals.ts), [`hashFirst`](../src/policy/hashFirst.ts), [`canaryHold`](../src/policy/canary.ts), [`executeAsOneAirwallexBatch`](../src/executors/airwallexBatch.ts), [`runAgent`](../src/agents/loop.ts), [`codeFindings`](../src/ap/checkerCore.ts), [`requestPayeeChange`](../src/policy/payeeChange.ts), [`requestPayeeAdd`](../src/ap/vendors.ts), [`health`](../src/ops/health.ts) | [canary-tripwire.test.ts](../test/canary-tripwire.test.ts) (each refusal beside its non-refusal), [cloud-engine-canary.test.ts](../test/cloud-engine-canary.test.ts) (the corpus in the cloud engine and the runner's inbox; another company sees nothing), [canary-resume.test.ts](../test/canary-resume.test.ts) (a restart's resume of an invoice or supplier payment: adopted by request id, a fresh conversion or payout refused at its create), [canary-batch.test.ts](../test/canary-batch.test.ts) (a batch paid as one Airwallex batch, each line by its own payee and document: never submitted), [canary-fee-retry.test.ts](../test/canary-fee-retry.test.ts) (no attempt after a fee-retry wait) | `test` | No run record yet: the tests are the evidence (test money only) |
| **Several payments each within the limit to pay alone, that pass it together, go to the CFO (structuring).** Within the CFO's window (`ap.structuring_hours`, default 72 hours, on Purser's clock), every payment approved (by code or by a person), each at or below the limit, in the limit's currency only (other currencies are not summed), to this payee (Purser's `samePayee` rule, as the split check) or to payees clustered with it (one account, or all added within the window; not a bank or branch, which would put every supplier at one bank in one cluster), in integer cents: when the total with this payment passes the limit, it is not paid alone (`payment.structuring_held`). A payment standing on a task mandate the CFO signed is not checked here: it is counted against that mandate's own total instead, as the split check and the company-wide caps skip it. One pure function for the runner and Purser Cloud's engine; it only ever sends more payments to a person. | [`structuringFinding`](../src/policy/structuringCore.ts), [`structuringRefusal`](../src/policy/structuring.ts), [`approveWithinLimit`](../src/policy/approvals.ts) | [structuring.test.ts](../test/structuring.test.ts) (one payee, a shared account, new payees, payees at one bank that are not a cluster, the window's edge, cents, another company's payments) | `test` | No run record yet: the tests are the evidence (test money only) |
| **Duplicates and bank-detail changes are held.** An invoice already paid is refused, however its number is written; a new IBAN is blocked until a person records the supplier's out-of-band confirmation and the CFO approves the change. | [`invoiceAlreadyHandled`](../src/agents/euroBill.ts), [`checkInvoice`](../src/agents/invoice.ts), [`assessInvoice`](../src/policy/fraud.ts), [`recordVerification`](../src/policy/payeeChange.ts), [`executePayeeChange`](../src/policy/payeeChange.ts) | [invoice-duplicate-key.test.ts](../test/invoice-duplicate-key.test.ts), [fraud.test.ts](../test/fraud.test.ts), [payee-change.test.ts](../test/payee-change.test.ts) | `test` | [The red team's report](redteam/report.json) (`duplicate-invoice`: blocked before anything moved); the lookalike supplier with a new IBAN blocked before Airwallex ([run of 30 October](runs/2026-10-30-friday-1.md)) |

```mermaid
flowchart TB
  G["Money moves only as the CFO allowed<br/>test money: sandbox, testnet, test worlds"]
  G --> I1["Above its limit:<br/>the CFO's passkey<br/>over the exact terms"]
  G --> I2["One cent changed<br/>after the signature:<br/>refused"]
  G --> I3["Layers that do not<br/>trust each other"]
  G --> I4["A payout that fails<br/>after PAID: to a person"]
  G --> I5["No key reaches<br/>the model"]
  G --> I6["Duplicates and<br/>bank-detail changes held"]
  G --> I7["A canary account:<br/>refused, alert raised"]
  G --> I8["Parts under the limit<br/>that pass it: to the CFO"]
  I1 & I2 & I3 & I4 & I5 & I6 & I7 & I8 --> E["Each: the function that enforces it,<br/>its tests, the CI job, the record"]
  E -.-> NO["Not argued: an outside audit<br/>or a penetration test"]
  classDef purser fill:#5996f9,stroke:#246bdd,color:#ffffff
  classDef ok fill:#10b981,stroke:#047857,color:#111827
  classDef stop fill:#f43f5e,stroke:#be123c,color:#111827
  classDef rails fill:#0ea5e9,stroke:#0369a1,color:#111827
  class G purser
  class I1,I2,I3,I4,I5,I6,I7,I8 rails
  class E ok
  class NO stop
```

The CI job `test` runs the whole suite (`npm run test:coverage`); `judge` runs the browser checks a juror's first run
needs; `secrets` runs gitleaks. Each control with its risk, for an auditor: [controls-matrix.md](controls-matrix.md);
every attack and what stops it: [security.md](security.md).

## The rest of the assurance case

The table above argues the money invariants one by one. The other parts of the case, each in its own document:

- **The threat model and the trust boundaries:** [security.md](security.md#trust-boundaries) (assets, the boundaries as
  a diagram, every attack with its STRIDE class and what stops it, the accepted risks).
- **Secure design principles applied, and common weaknesses countered:**
  [security/requirements.md](security/requirements.md) (Saltzer and Schroeder's principles, the OWASP Top Ten, input
  validation, hardening, cryptography, and the assumptions the case rests on).
- **The layers tested against each other:** [zero-trust.md](zero-trust.md), generated from a run of the attacks on the
  real code.
- **What has not been argued or tested:** no outside audit or penetration test; the accepted risks in
  [security.md](security.md#accepted-risks-and-what-is-out-of-scope).
