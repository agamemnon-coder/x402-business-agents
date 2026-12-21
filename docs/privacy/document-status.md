# Privacy and contract documents: status

> **An engineering inventory, not legal advice.** Where each privacy or contract document stands, as the documents
> themselves record it on 30 November 2026. Nothing here has been reviewed by counsel or signed with anyone; test money
> only. `test/privacy-docs.test.ts` holds each row to the document it names.

Status means: **draft** (written by the maintainer, not reviewed by a lawyer or privacy professional), **reviewed**
(reviewed by such an adviser, with the review recorded in the document) or **signed** (agreed and signed by the parties).
Every document is **draft** today. The owner is the maintainer (`.github/CODEOWNERS` names one code owner for every
path); where a document names another owner in a deployment, the column says so.

| Document | Where | Owner | Applies to | Status | What the document itself records |
|---|---|---|---|---|---|
| Privacy notice | [/privacy](https://kit11.max-31b.workers.dev/privacy), built from [src/redesign/privacy.ts](../../src/redesign/privacy.ts) | The maintainer | The public site, the hands-on demo (/try) and Purser Cloud | **draft** | Published; does not say "compliant", because nobody has audited it and no data processing agreement is recorded; since 21 December 2026 it names the legal entity (Purser, an eenmanszaak, KvK 99470160; [owner-checklist.md](owner-checklist.md), item 1), its cookies, the pilot form's sign-in and a Dutch summary |
| Data processing agreement (template) | [docs/compliance/templates/dpa.md](../compliance/templates/dpa.md) | The maintainer | A company that uses Purser Cloud (controller) and Purser Cloud's operator (processor) | **draft** | Version 1.0, 26 November 2026; "Reviewed by counsel: No"; "Signed: With nobody"; the processor's name is a blank |
| Subprocessor register | [docs/compliance/third-parties.md](../compliance/third-parties.md) (generated from [third-parties.json](../compliance/third-parties.json)) | The maintainer | Every outside service Purser's code calls | **draft** | 20 providers; contracts: none yet (each account is a test or developer account on the provider's standard terms) |
| Record of processing activities (RoPA, GDPR Art. 30) | [docs/compliance/gdpr.md](../compliance/gdpr.md#record-of-processing-activities-art-30) | The maintainer; in a deployment, the controller's data protection lead | The runner and Purser Cloud, activities R1 to R13; since 30 November also Purser's own controller record and the processor's Art. 30(2) record | **draft** | Version 1.0, 26 November 2026, review by 26 May 2027; drawn up for a deploying business to adopt, with the controller's name and contact blank |
| DPIA for the agents (GDPR Art. 35) | [docs/compliance/gdpr.md](../compliance/gdpr.md#dpia-for-the-agents-art-35); for Purser Cloud as a whole (30 November): [docs/compliance/dpia-purser-cloud.md](../compliance/dpia-purser-cloud.md) | The maintainer; in a deployment, the controller's data protection lead | The agents that read invoices and propose payments | **draft** | Done by the maintainer without a DPO or data subjects consulted; whether a fuller DPIA is needed is for the owner and an adviser to decide ([owner-checklist.md](owner-checklist.md), item 7) |
| Retention and deletion | [docs/privacy/retention.md](retention.md); the runner's ledger: [docs/compliance/retention.md](../compliance/retention.md) | The maintainer; in a deployment, the controller | Purser Cloud's stores; the runner's ledger | **draft** | The engineering team's reading of Dutch law and the GDPR; "the owner must confirm them with a qualified adviser"; the runner's periods: version 1.0, 26 November 2026, review by 26 May 2027 |
| Incident response | [docs/compliance/incident-response.md](../compliance/incident-response.md); the breach register: [docs/compliance/breach-register.md](../compliance/breach-register.md) | The maintainer, as incident lead | Incidents on the runner and Purser Cloud, breaches included (GDPR Art. 33) | **draft** | Version 1.0, 26 November 2026, review by 26 May 2027 and after every SEV-1 or SEV-2; no incident has ever been reported to an authority |
| Owner checklist | [docs/privacy/owner-checklist.md](owner-checklist.md) | The owner (only the owner can do its steps) | What must happen before any real company's data, and on each Purser Cloud deployment | **draft** | Written 30 November 2026; "Nothing here is done yet unless it says so" |

Where each store and processor keeps or handles the data: [where-data-is-processed.md](where-data-is-processed.md).
What is stored and why: [data-inventory.md](data-inventory.md).
