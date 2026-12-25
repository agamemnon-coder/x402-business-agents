# Detection coverage by MITRE ATT&CK technique (P20-018, P24-012)

Sentinel Guard's detectors and the attacks they answer, by ATT&CK (Enterprise) technique; AI-specific techniques are in
[atlas-mapping](../atlas-mapping.md). Evidence: the weekly guard drill (`scripts/guard-drill.ts`) replays five recorded scenarios; the other detectors are
covered by the detector tests (`test/sentinel-guard*.test.ts`, `test/guard-recon-signals.test.ts`).

| Detector | ATT&CK technique | Weekly drill scenario |
|---|---|---|
| signature-burst | T1110 Brute Force | signature-burst brute force |
| api-abuse | T1110, T1595 Active Scanning | (detector tests) |
| new-payee, bank-details-change | T1565.001 Stored Data Manipulation (payee swap) | payee-swap fraud |
| payment-refusals (incl. reconcile differences) | T1565 Data Manipulation; T1657 Financial Theft | (detector tests) |
| key-log-event | T1098 Account Manipulation (additional credentials) | (detector tests) |
| code-transparency-mismatch | T1195 Supply Chain Compromise | (detector tests) |
| notary-trouble | T1499 Endpoint Denial of Service | notary outage |
| webhook-signature-failure | T1557 Adversary-in-the-Middle (forged callbacks) | (detector tests) |
| injection-campaign | T1566 Phishing (malicious documents) | injection campaign |
| csprng-failure, pq-verify-disagreement | T1600 Weaken Encryption | PQ verifier disagreement |
| control-change | T1098 Account Manipulation (a person, a safeguard or a payment rule changed) | (detector tests) |
