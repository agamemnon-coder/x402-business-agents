# This month

<!-- Made by npm run controls:fresh (src/compliance/fresh.ts). Never edit it: do the thing, then run it again. -->

**December 2026: this month you must do these three things.** Written on 24 December 2026.

1. **Sign Purser up where security holes must be reported.** Without it you cannot report a hole that is being abused within the 24 hours the law gives. It is ENISA's Single Reporting Platform; note the Dutch contact point (CSIRT) too. Due on 31 January 2027. Start here: [regulatory-perimeter.md](regulatory-perimeter.md).
2. **Send the pilot texts to a lawyer.** Until a lawyer has read them, no company may put a real invoice in. This can take weeks, so start now. Start here: [regulatory-perimeter.md](regulatory-perimeter.md).
3. **Review who has access.** Someone who no longer needs a login may still have one. It is due every quarter and no review is recorded yet. Go through the four rows and write the date on the page. Start here: [access-recertification.md](../security/access-recertification.md).

2 more things wait; they come up here when one of these is done.

Beside these, every week: the sanctions list. The one in use is good until 31 December 2026; after that Purser holds payments above the limit. Run `npm run sanctions:update`, merge, deploy.

## Is each protection still shown to work?

No proof was too old on 24 December 2026. A state with a day in it ends on that day: after it, read the row as too old, whatever it says.

Of 38 controls: 18 have a dated record within its limit, 16 only a test on made-up data, 2 only a page, 2 nothing that shows it happened, 0 a proof that is too old.

| Control | State | Last shown | Good until | Still open |
|---|---|---|---|---|
| PC-01 Passkey-signed exact terms | proven until 18 January 2027 | 2026-12-18 ([latest.json](../runs/agents-nightly/latest.json)) | 2027-01-18 | No customer has signed a payment yet: the signatures are the maintainer's and a test passkey's. |
| PC-02 Execution re-checks the signed terms | proven until 12 March 2027 | 2026-12-10 ([redteam-api.json](../evidence/redteam-api.json)) | 2027-03-12 | Not tried by an outside tester. |
| PC-03 Limits as hashed policy versions | proven until 18 January 2027 | 2026-12-18 ([latest.json](../runs/agents-nightly/latest.json)) | 2027-01-18 | The limit in that run is the test company's default; no CFO signed it. |
| PC-04 Policy changes only by an approved change | tested only | [policy-versions.test.ts](../../test/policy-versions.test.ts) | each change | No dated record of a policy change by a customer. |
| PC-05 Segregation of duties and four eyes | proven until 1 May 2027 | 2026-10-30 ([four-eyes.json](../runs/four-eyes.json))<br>[four-eyes.test.ts](../../test/four-eyes.test.ts) | 2027-05-01 | Two keys, not two people: one person runs Purser, so two people have never been shown. |
| PC-06 Emergency stop and agent stops | proven until 28 May 2027 | 2026-11-26 ([2026-11-26-stop-at-rail-live.json](../runs/2026-11-26-stop-at-rail-live.json)) | 2027-05-28 | The stop has not been timed with a person reaching for a phone. |
| PC-07 Agent principals with capabilities | tested only | [principals.test.ts](../../test/principals.test.ts) | each change | No dated record of an agent revoked in use. |
| PC-08 Signed agent identity | tested only | [agent-identity.test.ts](../../test/agent-identity.test.ts) | each change | No outside agent has connected with a key of its own. |
| PC-09 Task mandates and short-lived tokens | tested only | [task-mandates.test.ts](../../test/task-mandates.test.ts) | each change | No dated record of a mandate in use by a customer. |
| PC-10 Hash-chained audit log and signed audit pack | proven until 18 January 2027 | 2026-12-18 ([latest.json](../runs/agents-nightly/latest.json))<br>2026-12-22 ([restore-drill.json](../evidence/restore-drill.json)) | 2027-01-18 | No outside auditor has read an audit pack. |
| PC-11 Refusals and holds recorded | proven until 18 January 2027 | 2026-12-18 ([latest.json](../runs/agents-nightly/latest.json)) | 2027-01-18 | Nobody reads the refusals every month on record. |
| PC-12 Rationale record per payment | tested only | [payment-rationale.test.ts](../../test/payment-rationale.test.ts) | each change | No dated record outside the tests. |
| PC-13 Anomaly, fraud and payee-change holds | proven until 18 January 2027 | 2026-12-18 ([latest.json](../runs/agents-nightly/latest.json)) | 2027-01-18 | The attacks are Purser's own; no real fraud attempt has been met. |
| PC-14 Webhook signatures checked twice | tested only | [property-webhooks.test.ts](../../test/property-webhooks.test.ts) | each change | No dated record outside the tests. |
| PC-15 Reconciliation with the rails | tested only | [reconcile.test.ts](../../test/reconcile.test.ts) | each change | No dated record that the hourly comparison ran in production. |
| PC-16 Each AI reading logged | proven until 18 January 2027 | 2026-12-18 ([latest.json](../runs/agents-nightly/latest.json)) | 2027-01-18 | Nobody reads the log every month on record. |
| PC-17 Secrets handling | proven until 25 June 2027 | 2026-12-24 ([key-drill.json](../evidence/key-drill.json)) | 2027-06-25 | The real keys have a longest life on paper; the day each was set is not written down, so no key's age can be shown. |
| PC-18 Data classification | tested only | [data-classification.test.ts](../../test/data-classification.test.ts) | each change | Covers the tables, not files on a laptop or in mail. |
| PC-19 Testing: evals, red team, tamper matrix, fuzzing, chaos | proven until 20 February 2027 | 2026-12-21 ([rerun-2026-12-21.json](../redteam/rerun-2026-12-21.json))<br>2026-12-13 ([fuzzing.json](../evidence/fuzzing.json))<br>2026-11-20 ([chaos-money.json](../evidence/chaos-money.json)) | 2027-02-20 | These are the runs with fixed input; runs with a live model are not counted here. No outside tester has done a penetration test. |
| PC-20 Incident runbook | proven until 6 March 2027 | 2026-12-04 ([gameday-cloudflare-takeover-2026-12-04.json](../evidence/gameday-cloudflare-takeover-2026-12-04.json))<br>2026-12-04 ([gameday-prompt-injection-2026-12-04.json](../evidence/gameday-prompt-injection-2026-12-04.json)) | 2027-03-06 | The drills time the code, not a person. |
| PC-21 Code change control | proven until 13 March 2027 | 2026-12-11 ([github-settings.json](../evidence/github-settings.json)) | 2027-03-13 | No second person approves a change; one person cannot. |
| PC-22 Transparency to the people who use it | tested only | [ai-disclosure-surfaces.test.ts](../../test/ai-disclosure-surfaces.test.ts) | each change | Nobody outside Purser has been asked whether the labels are clear. |
| PC-23 Threat model and risk analysis | tested only | [assurance.test.ts](../../test/assurance.test.ts) | each change | No outside review of the threat model. |
| PC-24 Roles and responsibilities | on paper only until 26 May 2027 | [ai-policy.md](ai-policy.md) | 2027-05-26 | One person holds every role; the controller and the deputy are vacant. |
| PC-25 Passkey enrolment and revocation | proven until 6 March 2027 | 2026-12-04 ([gameday-lost-passkey-2026-12-04.json](../evidence/gameday-lost-passkey-2026-12-04.json)) | 2027-03-06 | Not practised with a customer's phone. |
| PC-26 Automation-bias signal on the approval page | tested only | [compliance-evidence.test.ts](../../test/compliance-evidence.test.ts) | each change | No figure from real approvals yet. |
| PC-27 AI policy and AI impact assessment | tested only until 26 May 2027 | [ai-policy.md](ai-policy.md)<br>[ai-impact-assessment.md](ai-impact-assessment.md)<br>[ai-impact-coverage.test.ts](../../test/ai-impact-coverage.test.ts)<br>[ai-bom.test.ts](../../test/ai-bom.test.ts) | 2027-05-26 | Written and approved by the same person. |
| PC-28 Instructions for use for deployers | tested only until 26 May 2027 | [instructions-for-use.md](instructions-for-use.md)<br>[instructions-figures.test.ts](../../test/instructions-figures.test.ts) | 2027-05-26 | No customer has reviewed them. |
| PC-29 Incident classification, response and reporting | not proven | never | - | No incident record has been filled in, so the classes have never been used on a real event. |
| PC-30 ICT third-party register and exit plans | proven until 23 June 2027 | 2026-12-22 ([third-parties.json](third-parties.json)) | 2027-06-23 | No supplier's own audit report has been read on record. |
| PC-31 Retention defaults and the retention check | proven until 25 June 2027 | 2026-12-24 ([deletion-drill.json](../evidence/deletion-drill.json))<br>[cloud-retention.test.ts](../../test/cloud-retention.test.ts)<br>[cloud-worker-entry.test.ts](../../test/cloud-worker-entry.test.ts) | 2027-06-25 | Drilled on a local copy. The daily job now logs what it deleted (retention_run); no such line from production is kept as a record. |
| PC-32 Supply chain: SBOM, signed releases, dependency and secret scanning | proven until 14 March 2027 | 2026-12-12 ([dependency-provenance.json](../evidence/dependency-provenance.json)) | 2027-03-14 | Not every package is published with a signed origin. |
| PC-33 Application security verification | proven until 12 March 2027 | 2026-12-10 ([redteam-api.json](../evidence/redteam-api.json)) | 2027-03-12 | Purser's own assessment; no outside tester. |
| PC-34 eIDAS evidence export, time-stamp and QES adapter | tested only | [eidas-evidence.test.ts](../../test/eidas-evidence.test.ts) | each change | Off by default; tried against stand-ins only, never a qualified provider. |
| PC-35 GDPR records and data subjects' rights | tested only until 26 May 2027 | [privacy-trace.test.ts](../../test/privacy-trace.test.ts)<br>[pilot-subject-rights.test.ts](../../test/pilot-subject-rights.test.ts)<br>[gdpr.md](gdpr.md) | 2027-05-26 | No request from a real person has been answered yet; no processing contract is signed. |
| PC-36 EU AI Act classification and transparency to users | tested only until 26 May 2027 | [ai-act-classification.md](ai-act-classification.md)<br>[ai-disclosure-surfaces.test.ts](../../test/ai-disclosure-surfaces.test.ts) | 2027-05-26 | No lawyer has reviewed the classification. |
| PC-37 AI technical documentation, quality management and AI literacy | not proven | never | - | The papers exist; the record of who learned what is empty. |
| PC-38 Contract templates and the transfers note | on paper only until 26 May 2027 | [dpa.md](templates/dpa.md)<br>[transfers.md](transfers.md) | 2027-05-26 | Templates: signed with nobody, read by no lawyer. |

How long each proof is good for, and how to make it again: [src/compliance/fresh.ts](../../src/compliance/fresh.ts). All dates in one list: [company-deadlines.json](../evidence/company-deadlines.json). What each control does: [controls.md](controls.md).
