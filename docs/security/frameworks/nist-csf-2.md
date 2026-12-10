# NIST CSF 2.0 and SP 800-53: where Purser's controls sit (X-PLAN-013, P24-003)

A selected mapping, not a compliance claim. Each CSF 2.0 function, the Purser controls behind it, and the SP 800-53
Rev. 5 families they correspond to.

| CSF 2.0 function | Purser | SP 800-53 families |
|---|---|---|
| GOVERN (GV) | GOVERNANCE.md, money-path invariants in CLAUDE.md, exception register, policies | PM, PL, SR |
| IDENTIFY (ID) | asset register, data classification, threat models (STRIDE, LINDDUN), blast radius, master checklist | CM-8, RA, PM-5 |
| PROTECT (PR) | passkeys + PQ leg, tenant isolation, sealing, least-privilege keys, signed releases, OS hardening | AC, IA, SC, SI-7, CM-7 |
| DETECT (DE) | Sentinel Guard detectors, security log to Axiom, CT watch, config integrity, code-scan baseline | AU, SI-4, CA-7 |
| RESPOND (RS) | alarm pause, emergency stop, runbooks, customer notices, forensic preservation | IR |
| RECOVER (RC) | backups and Time Travel, recovery of keys (two people, cooling-off), region-and-failover | CP |
