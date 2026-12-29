# Pilot onboarding checklist (P25-022)

For the company and for Purser, in order. Test money only.

`GET /v1/pilot/progress` shows where a company stands, from its own records (11 Dec). Steps 2 to 11 are done or open,
and an open step names the records it lacks. Step 1 is marked outside: no record in Purser Cloud can show it,
so it is ticked off by hand. The answer gives kinds and counts only, never who. Each step also has an id and the
console page where it is done (`href`), and `next` is the first open step the company can do itself (16 Dec; the agreement is Purser's to record): the console's Onboarding progress
page shows that one step on top, in plain words (English or Dutch) with a link, then the list, the month's invoice
quota once it bites, and the Feedback box.

| # | Step | Who | Done when |
|---|---|---|---|
| 1 | Pilot request on [purseragent.com/join](https://purseragent.com/join), confirmed with the button in the e-mail; intro call | Company, Purser | Scope agreed: flows, limits, people |
| 2 | Pilot agreement signed ([template](../compliance/templates/pilot-agreement.md)) | Company, Purser | Signed copy on file, and recorded on the platform page: before that the company's own invoices are refused ([agreement-gate.md](agreement-gate.md)), except one an owner hands in with [a tick](agreement-gate.md#the-second-door-a-tick-at-the-upload); practice invoices work |
| 3 | Sandbox company created (`POST /v1/admin/tenants` with `sandbox`) | Purser | Company in Purser Cloud; every page says "Test money only" |
| 4 | Owner signs in, enrols a passkey; the PQ leg bound | Company owner | Key log shows both |
| 5 | An alert channel added under Connections | Owner | A channel listed; without one every signed payment waits until it is confirmed once more |
| 6 | Second approver and CFO invited, each with their own passkey | Owner | Roles in Settings |
| 7 | Policy set: limits, four eyes above EUR 10,000, call-back on | CFO | Signed policy in the audit log |
| 8 | A phone number added for each supplier (owner, passkey) | Owner | Contacts listed under Call-backs |
| 9 | First invoices: a scenario pack or own PDFs | AP clerk | Invoices in the inbox |
| 10 | First approval and payment on the sandbox | CFO | Payment PAID, proof bundle downloaded |
| 11 | 30-minute walkthrough: approve, cancel window, emergency stop, call-back | Purser | The company did each once |
