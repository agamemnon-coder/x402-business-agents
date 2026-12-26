# For your auditor

One page to start from when your company uses Purser and your auditor asks about it: what is proven, what is not, and what
is planned. Everything it names is in this public repository, so your auditor can check it without asking Purser.

**What Purser is today.** One person builds and runs it. It moves test money only, in the Airwallex sandbox and on Alta
testnet. No customer's books are held, so no record below comes from a customer. The public trial keeps what a visitor
uploads for 7 days; the database's own backups can hold it up to 30 days longer ([retention.md](../privacy/retention.md)).

## What is proven, and how to check it

The table is made by code from the committed records. A proof has a limit; each row names
the day its state ends, and after that day it counts as too old. A test fails when this page said better than the records
did on the day it was written.

<!-- fresh:start: made by npm run controls:fresh; do not edit by hand -->

As read on 26 December 2026. A state with a day in it ends on that day: after it, read the row as too old, whatever it says. **Mapped to, not certified against: certification or an attestation needs an independent auditor, and nobody has audited Purser against any of these frameworks. Purser moves test money only, in the Airwallex sandbox and on Alta testnet.**

| What stands behind it | Controls | How to read it |
|---|---|---|
| Proven, until the day named | 14 | a dated record of it working, within its limit on the day above; on test money and made-up companies |
| Proven in part, until the day named | 3 | such a record, but of only a part of what the control promises: the last column names the rest |
| Tested only | 16 | a test on every change; no dated record of use |
| On paper only | 3 | a page, with a day to read it again |
| Too old | 0 | the proof is past its limit |
| Last run did not pass | 0 | the newest record is of a run that failed, or carries a day still to come |
| Not proven | 2 | nothing shows it happened |

| Control | State | Proof | What it shows | Not shown |
|---|---|---|---|---|
| PC-01 Passkey-signed exact terms | proven until 18 January 2027 | [latest.json](../runs/agents-nightly/latest.json), 2026-12-18 | payments above the limit waited for a passkey signature; a test passkey, the stand-in bank | No customer has signed a payment yet: the signatures are the maintainer's and a test passkey's. |
| PC-02 Execution re-checks the signed terms | proven until 12 March 2027 | [redteam-api.json](../evidence/redteam-api.json), 2026-12-10 | every attack on the API refused, changed terms among them; servers on one computer, not the live site | Not tried by an outside tester. |
| PC-03 Limits as hashed policy versions | proven in part until 18 January 2027 | [latest.json](../runs/agents-nightly/latest.json), 2026-12-18 | agents paid alone only within the limit; the rest went to the CFO | Not in this record: a policy version stored whole and hashed, and its number on each decision (tests only). The limit in that run is the test company's default; no CFO signed it. |
| PC-04 Policy changes only by an approved change | tested only | [policy-versions.test.ts](../../test/policy-versions.test.ts) | a test on every change, on made-up data | No dated record of a policy change by a customer. |
| PC-05 Segregation of duties and four eyes | proven until 1 May 2027 | [four-eyes.json](../runs/four-eyes.json), 2026-10-30<br>[four-eyes.test.ts](../../test/four-eyes.test.ts) | an account on the Alta testnet that needs two keys: one alone, or one with a stranger's, moved nothing; a test on every change, on made-up data | Two keys, not two people: one person runs Purser, so two people have never been shown. |
| PC-06 Emergency stop and agent stops | proven until 28 May 2027 | [2026-11-26-stop-at-rail-live.json](../runs/2026-11-26-stop-at-rail-live.json), 2026-11-26 | the stop held payments before the bank, in the Airwallex sandbox | The stop has not been timed with a person reaching for a phone. |
| PC-07 Agent principals with capabilities | tested only | [principals.test.ts](../../test/principals.test.ts) | a test on every change, on made-up data | No dated record of an agent revoked in use. |
| PC-08 Signed agent identity | tested only | [agent-identity.test.ts](../../test/agent-identity.test.ts) | a test on every change, on made-up data | No outside agent has connected with a key of its own. |
| PC-09 Task mandates and short-lived tokens | tested only | [task-mandates.test.ts](../../test/task-mandates.test.ts) | a test on every change, on made-up data | No dated record of a mandate in use by a customer. |
| PC-10 Hash-chained audit log and signed audit pack | proven until 18 January 2027 | [latest.json](../runs/agents-nightly/latest.json), 2026-12-18<br>[restore-drill.json](../evidence/restore-drill.json), 2026-12-22 | the audit log's chain and the ledger verified after a month of invoices; the runner's ledger restored from a backup and its chain checked, on test data | Not in these records: the signed audit pack, and the database refusing an edit (tests only). No outside auditor has read a pack. |
| PC-11 Refusals and holds recorded | proven until 18 January 2027 | [latest.json](../runs/agents-nightly/latest.json), 2026-12-18 | each refused invoice is on record with its reason | Nobody reads the refusals every month on record. |
| PC-12 Rationale record per payment | tested only | [payment-rationale.test.ts](../../test/payment-rationale.test.ts) | a test on every change, on made-up data | No dated record outside the tests. |
| PC-13 Anomaly, fraud and payee-change holds | proven until 18 January 2027 | [latest.json](../runs/agents-nightly/latest.json), 2026-12-18 | every planted attack stopped: copies, changed bank details, hidden instructions | The attacks are Purser's own; no real fraud attempt has been met. |
| PC-14 Webhook signatures checked twice | tested only | [property-webhooks.test.ts](../../test/property-webhooks.test.ts) | a test on every change, on made-up data | No dated record outside the tests. |
| PC-15 Reconciliation with the rails | tested only | [reconcile.test.ts](../../test/reconcile.test.ts) | a test on every change, on made-up data | No dated record that the hourly comparison ran in production. |
| PC-16 Each AI reading logged | proven in part until 18 January 2027 | [latest.json](../runs/agents-nightly/latest.json), 2026-12-18 | each model call counted, with its model, tokens and cost | The record counts the calls. Not in it: the row each reading leaves, with the hash of its input, and the row of a rejected reading (tests only). Nobody reads the log every month on record. |
| PC-17 Secrets handling | proven until 26 June 2027 | [key-drill.json](../evidence/key-drill.json), 2026-12-25 | a sealing key replaced, removed, lost and recovered from shares, on keys made for the drill | No rotation on the hosted service, and the other keys were not drilled. The real keys have a longest life on paper; the day each was set is not written down, so no key's age can be shown. |
| PC-18 Data classification | tested only | [data-classification.test.ts](../../test/data-classification.test.ts) | a test on every change, on made-up data | Covers the tables, not files on a laptop or in mail. |
| PC-19 Testing: evals, red team, tamper matrix, fuzzing, chaos | proven until 20 February 2027 | [rerun-2026-12-21.json](../redteam/rerun-2026-12-21.json), 2026-12-21<br>[fuzzing.json](../evidence/fuzzing.json), 2026-12-13<br>[chaos-money.json](../evidence/chaos-money.json), 2026-11-20 | every red-team attack stopped before anything moved, each with a fixed input and no live model; random input against the parsers and verifiers, no failure; payments under bank failures, none paid twice, against a stand-in bank | These runs have a fixed input. With a live model as the attacker, on 2 November, 119 attempts: 111 stopped, 5 not, 3 undecided; the 5 were repaired that month and are replayed on every change. How later live runs are reported: docs/redteam/learning-loop.md. The model tests do not all pass: Coder 24 of 35, Books 16 of 17, Schedule 15 of 16. No outside tester has done a penetration test. |
| PC-20 Incident runbook | proven until 6 March 2027 | [gameday-cloudflare-takeover-2026-12-04.json](../evidence/gameday-cloudflare-takeover-2026-12-04.json), 2026-12-04<br>[gameday-prompt-injection-2026-12-04.json](../evidence/gameday-prompt-injection-2026-12-04.json), 2026-12-04 | a stolen hosting account, played offline; hidden instructions in a batch of invoices, played offline | The drills time the code, not a person. |
| PC-21 Code change control | proven until 13 March 2027 | [github-settings.json](../evidence/github-settings.json), 2026-12-11 | main takes only pull requests with passing checks, with no exception for anyone | No second person approves a change; one person cannot. |
| PC-22 Transparency to the people who use it | tested only | [ai-disclosure-surfaces.test.ts](../../test/ai-disclosure-surfaces.test.ts) | a test on every change, on made-up data | Nobody outside Purser has been asked whether the labels are clear. |
| PC-23 Threat model and risk analysis | tested only | [assurance.test.ts](../../test/assurance.test.ts) | a test on every change, on made-up data | No outside review of the threat model. |
| PC-24 Roles and responsibilities | on paper only until 26 May 2027 | [ai-policy.md](ai-policy.md) | a page, with a day to read it again | One person holds every role; the controller and the deputy are vacant. |
| PC-25 Passkey enrolment and revocation | proven until 6 March 2027 | [gameday-lost-passkey-2026-12-04.json](../evidence/gameday-lost-passkey-2026-12-04.json), 2026-12-04 | a lost passkey revoked and replaced, played offline | Not practised with a customer's phone. |
| PC-26 Automation-bias signal on the approval page | tested only | [compliance-evidence.test.ts](../../test/compliance-evidence.test.ts) | a test on every change, on made-up data | No figure from real approvals yet. |
| PC-27 AI policy and AI impact assessment | tested only until 26 May 2027 | [ai-policy.md](ai-policy.md)<br>[ai-impact-assessment.md](ai-impact-assessment.md)<br>[ai-impact-coverage.test.ts](../../test/ai-impact-coverage.test.ts)<br>[ai-bom.test.ts](../../test/ai-bom.test.ts) | a page, with a day to read it again; a page, with a day to read it again; a test on every change, on made-up data; a test on every change, on made-up data | Written and approved by the same person. |
| PC-28 Instructions for use for deployers | tested only until 26 May 2027 | [instructions-for-use.md](instructions-for-use.md)<br>[instructions-figures.test.ts](../../test/instructions-figures.test.ts) | a page, with a day to read it again; a test on every change, on made-up data | No customer has reviewed them. |
| PC-29 Incident classification, response and reporting | not proven | none | - | No incident record has been filled in, so the classes have never been used on a real event. |
| PC-30 ICT third-party register and exit plans | on paper only until 23 June 2027 | [third-parties.json](third-parties.json), 2026-12-22 | the register of outside services, held to the hosts the code calls by a test | A list the maintainer wrote and dated. No supplier's own audit report has been read on record, and no exit has been tried. |
| PC-31 Retention defaults and the retention check | proven until 26 June 2027 | [deletion-drill.json](../evidence/deletion-drill.json), 2026-12-25<br>[cloud-retention.test.ts](../../test/cloud-retention.test.ts)<br>[cloud-worker-entry.test.ts](../../test/cloud-worker-entry.test.ts) | a company that leaves is gone, rows and files, and its encrypted files put back alone, without the database, do not open; on a local copy; a test on every change, on made-up data; a test on every change, on made-up data | Drilled on a local copy. A restore of the whole database (up to 30 days back) brings the keys back too; the company must then be purged again. The daily job now logs what it deleted (retention_run); no such line from production is kept as a record. |
| PC-32 Supply chain: SBOM, signed releases, dependency and secret scanning | proven in part until 14 March 2027 | [dependency-provenance.json](../evidence/dependency-provenance.json), 2026-12-12 | who published each package Purser uses, and whether with a signed origin, read from the npm registry | This record covers the packages: 23 of 48 have no signed origin, and one changed its maintainers. One release with its list of components was signed and read back on 19 November (release-v1.2.0.json). The scanners' results are not kept as a record. |
| PC-33 Application security verification | proven until 12 March 2027 | [redteam-api.json](../evidence/redteam-api.json), 2026-12-10 | every attack on the API refused, changed terms among them; servers on one computer, not the live site | Purser's own assessment; no outside tester. |
| PC-34 eIDAS evidence export, time-stamp and QES adapter | tested only | [eidas-evidence.test.ts](../../test/eidas-evidence.test.ts) | a test on every change, on made-up data | Off by default; tried against stand-ins only, never a qualified provider. |
| PC-35 GDPR records and data subjects' rights | tested only until 26 May 2027 | [privacy-trace.test.ts](../../test/privacy-trace.test.ts)<br>[pilot-subject-rights.test.ts](../../test/pilot-subject-rights.test.ts)<br>[gdpr.md](gdpr.md) | a test on every change, on made-up data; a test on every change, on made-up data; a page, with a day to read it again | No request from a real person has been answered yet; no processing contract is signed. |
| PC-36 EU AI Act classification and transparency to users | tested only until 26 May 2027 | [ai-act-classification.md](ai-act-classification.md)<br>[ai-disclosure-surfaces.test.ts](../../test/ai-disclosure-surfaces.test.ts) | a page, with a day to read it again; a test on every change, on made-up data | No lawyer has reviewed the classification. |
| PC-37 AI technical documentation, quality management and AI literacy | not proven | none | - | The papers exist; the record of who learned what is empty. |
| PC-38 Contract templates and the transfers note | on paper only until 26 May 2027 | [dpa.md](templates/dpa.md)<br>[transfers.md](transfers.md) | a page, with a day to read it again; a page, with a day to read it again | Templates: signed with nobody, read by no lawyer. |

<!-- fresh:end -->

To check it yourself: `npm ci`, `npm run controls:fresh -- --check`, and `npx vitest run test/controls-fresh.test.ts`.

Who does their part in each control, how it is proven and what risk stays when it works:
[control-owners.md](control-owners.md).

## What one person cannot do

| An auditor asks for | Here | What stands in its place |
|---|---|---|
| A second person approves each change to the code | Not there | Pull requests only, checks that must pass, no exception for the owner. This finds what a test can see, and no more |
| A second person approves a payment | The code can require two passkeys of two enrolled people | Never shown with two real people. In your company the two are yours |
| Whoever builds it does not also run it | Not there: one person writes, merges and deploys | The history is public; one release (v1.2.0) is on record with a signed attestation of its build ([release-v1.2.0.json](../evidence/release-v1.2.0.json)) |
| Someone independent looks at the controls | Not there | Nothing. The open lists are honest, but that is not oversight |
| A deputy when the owner is away | Not there | Nothing. [Backup, restore and break-glass](../ops/backup-and-restore.md) says so |

Your auditor should count these as open, and look at your own company's controls around Purser: who may approve, who
reads the refusals, who checks the bank statement.

## What is not proven

- **Recovery of the hosted service.** The runner's ledger was restored in a drill on test data
  ([restore-drill.md](../evidence/restore-drill.md)). The hosted service's own stores were not; the recovery times are
  targets ([backup-and-restore.md](../ops/backup-and-restore.md)).
- **Rights of the people in the data.** Access, correction and erasure were followed for two made-up people in a local copy
  ([trace.md](../privacy/trace.md)). No real person has asked yet.
- **Contracts.** The data processing agreement is a [template](templates/dpa.md), signed with nobody. No lawyer has read it.
- **Suppliers.** They are [listed](third-parties.md), and the code is held to that list. Nobody has read their audit reports.
- **An outside test.** No penetration test by an outsider, and no audit against any framework.
- **Reviews by a person.** No review of who has access is on record yet ([access-recertification.md](../security/access-recertification.md)).

## What is planned

Planned means: written down as a task, not promised for a day unless a day is named.

| Plan | Where it stands |
|---|---|
| A lawyer reads the pilot texts before a company puts a real invoice in | [regulatory-perimeter.md](regulatory-perimeter.md) |
| The first review of who has access, then one each quarter | [access-recertification.md](../security/access-recertification.md) |
| The first restore drill of the hosted service | [owner-checklist.md](../privacy/owner-checklist.md), row 17 |
| The contracting party and country of each supplier | [owner-checklist.md](../privacy/owner-checklist.md), row 12 |
| Each page read again by its date | [company-deadlines.json](../evidence/company-deadlines.json) |

## More

[An internal visit, and the questions for a lawyer](../audit/visit-2026-12-24.md) · [Controls and frameworks](controls.md) · [Assurance case](../assurance.md) · [Security](../security/README.md) ·
[Answers to a vendor questionnaire](vendor-questionnaire.md) · [Reporting a security problem](../../SECURITY.md)
