# Pilot onboarding checklist (P25-022)

For the company and for Purser, in order. Test money only.

| # | Step | Who | Done when |
|---|---|---|---|
| 1 | Pilot request on /business; intro call | Company, Purser | Scope agreed: flows, limits, people |
| 2 | Pilot agreement signed ([template](../compliance/templates/pilot-agreement.md)) | Company, Purser | Signed copy on file |
| 3 | Sandbox company created (`POST /v1/admin/tenants` with `sandbox`) | Purser | Company in Purser Cloud, SANDBOX banner shown |
| 4 | Owner signs in, enrols a passkey; the PQ leg bound | Company owner | Key log shows both |
| 5 | Second approver and CFO invited, each with their own passkey | Owner | Roles in Settings |
| 6 | Policy set: limits, four eyes above EUR 10,000, call-back on | CFO | Signed policy in the audit log |
| 7 | Supplier contacts added (owner, passkey) | Owner | Contacts listed under Call-backs |
| 8 | First invoices: a scenario pack or own PDFs | AP clerk | Invoices in the inbox |
| 9 | First approval and payment on the sandbox | CFO | Payment PAID, proof bundle downloaded |
| 10 | 30-minute walkthrough: approve, cancel window, emergency stop, call-back | Purser | The company did each once |
