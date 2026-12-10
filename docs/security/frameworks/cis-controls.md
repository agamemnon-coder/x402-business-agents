# CIS Controls v8.1: Implementation Group 1 and beyond (P24-010)

| CIS control | Purser | Status |
|---|---|---|
| 1 Inventory of enterprise assets | asset register | in place |
| 2 Inventory of software assets | SBOM, CBOM, lockfiles | in place |
| 3 Data protection | data classification, sealing, retention, EU residency | in place |
| 4 Secure configuration | config integrity manifest, OS hardening, baseline headers | in place |
| 5 Account management | named admins, roles per company, recovery by two people | in place |
| 6 Access control management | passkeys, step-up, least-privilege keys; recertification procedure | in place; recertification is manual |
| 7 Continuous vulnerability management | OSV, VEX with 90-day review, deadlines per severity | in place |
| 8 Audit log management | hash-chained audit log, security log shipped to Axiom (EU) | in place |
| 9 E-mail and browser protections | CSP, Trusted Types on the approval screen | partial |
| 10 Malware defenses | malicious-code scan baseline; Purser OS signed /usr | partial |
| 11 Data recovery | D1 Time Travel, offsite backup | in place; restore drill by the owner |
| 12 Network infrastructure | Cloudflare; Purser OS egress proxy | in place |
| 13 Network monitoring | Sentinel Guard, CT watch | partial |
| 14 Security awareness | approver training in the admin guide | partial |
| 15 Service provider management | third-parties register, exit plans | in place |
| 16 Application software security | SSDF, code scanning policy, money-path reviews | in place |
| 17 Incident response | incident response, runbooks, customer notices | in place |
| 18 Penetration testing | external pentest | owner (not yet done) |

No CIS benchmark scan of the OS image yet (P06-043).
