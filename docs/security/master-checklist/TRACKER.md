# Master checklist: the tracker

The state of every item of the master checklist, as triaged on 10 December 2026 against `main` at `b4dded07`: the 887
items of [checklist.md](checklist.md), the items added in [PLAN.md](PLAN.md) (`X-PLAN-nnn`) and the extras recorded in
issue #591 (`X-591-nnn`). One row per item, with its evidence, its gap, who does it, a priority and an effort, in
[tracker.json](tracker.json). Updated as items land: P04-019 done on 10 December (test/bundle-secrets.test.ts); X-PLAN-029 done on 10 December
(test/pq-required-default.test.ts); the rows on the company, the domain, its mail and the first deployment brought up to date on 24 December.
The company's papers are in [docs/compliance](../../compliance/README.md).

**How it was made, and what it is not.** Five read-only agents each triaged one slice from the repository; every
evidence path they cited was then checked to exist (three were corrected). A status is that triage's judgement, not a
sign-off: a `done` is re-checked when its item is worked on, and nothing is ticked on a document's claim alone.

## Counts

| Status | Items |
|---|---|
| done | 613 |
| partial | 366 |
| open_code | 34 |
| open_owner | 69 |
| open_partner | 9 |
| not_applicable | 33 |
| duplicate | 23 |
| **total** | **1147** |

Who does the open and partial ones: code (a pull request here) 138, of which P1 8,
P2 73, P3 57; the owner 260, of which P1
88; outside parties 15;
later (not before a pilot) 65.

## P1 for code: built first, PR by PR

| Id | Item | Status | Effort | Gap |
|---|---|---|---|---|
| P02-024 | Rotation, expiry, revocation, compromise recovery and crypto migration | partial | M | Not by itself: a notary's pinned keys (people sign that), the runner's own checkpointer and a kept bring-your-own data key. No rotation has run in production. |
| P04-017 | Secret vault, dynamic credentials and short-lived access tokens | partial | L | No vault and no dynamic partner credentials: secrets live in Worker secrets and environment variables. The relay token alone is no longer enough once the runner has a key of its own. |
| P04-018 | Secret scanning in repo, CI, artifacts, logs, images, mobile apps and backups | partial | M | Repo, history, bundles, the release archive and the published run logs and records are scanned; the 8 GB workstation image is not (too large for the scanner) and no scan reads Cloudflare's log store. |
| P07-008 | Security-version monotonicity and anti-rollback state outside mutable disk | partial | M | Not run on the laptop's TPM or in a real boot. The workstation has no gate before its disk opens, so an older image still on it can be started by hand. Root on the running system can remove the TPM index. The number is raised by hand in each security release. |
| P07-023 | Rollback of application data without rollback of payment idempotency/revocation state | partial | M | The restore command, a company import and a runner's start end again what was ended after the copy: access, revoked keys and signed payments that were taken back. Undoing a restore also ends the access given since. Not yet rehearsed on a real account, and a runner machine lost with its keys folder starts from its copy alone. |
| P10-007 | No shared privileged long-lived platform tokens in tenant runners | partial | L | In Purser Cloud no engine holds the platform's key (worker/src/awxGateway.ts). A company that runs its own runner as a platform account still holds the platform's key there; needs a Purser-held service that signs bindings. |
| P10-008 | Dedicated payment execution service and restricted rail credentials | partial | L | In Purser Cloud the engine holds no bank key: the gateway does, and checks each payout's signed terms and signature itself. Still open: a call without a proof is refused only once AWX_GATEWAY_PROOF is on, the gateway shares a Worker with the website, and a company's own runner holds its own keys. |
| P13-030 | Provider credentials isolated in restricted execution service; no arbitrary agent access | partial | L | In Purser Cloud the engine holds no bank key: the gateway does, and checks each payout's signed terms and signature itself. Still open: a call without a proof is refused only once AWX_GATEWAY_PROOF is on, the gateway shares a Worker with the website, and a company's own runner holds its own keys. |

## P1 for the owner

| Id | Item | Status | Effort | Gap |
|---|---|---|---|---|
| P01-008 | Separation of duties and separation of privileges | partial | L | Four eyes counts passkeys, not people (open risk four-eyes-is-two-passkeys); one maintainer holds every platform role. |
| P01-019 | Security ownership, incident authority and independent reviewers | partial | L | One maintainer holds every role; no second reviewer or named incident deputy (Scorecard Code-Review 0). |
| P03-035 | Independent cryptographic audit and reproducible protocol test suite | partial | XL | Reproducible vectors exist; no independent cryptographic audit has been done or bought. |
| P04-004 | HSM/TPM/secure-element-backed keys for suitable algorithms | partial | L | TPM seals the appliance disk key; no signing key is in an HSM, TPM or secure element today. |
| P04-006 | External KMS/HSM with workload identity and least privilege | partial | M | Adapters are built and tested against a fake; no KMS account, no workload identity, not wired to a runner or Worker. |
| P04-013 | Key ceremony, dual control, split knowledge and documented custody | partial | M | Tools and the programme are written; no real root has been split and no ceremony or custody register exists. |
| P04-016 | Recovery keys offline, geographically separated and regularly tested | open_owner | M | Doc states no real root is split and no drill with custodians has run; shares, locations and custodians are the owner's. |
| P04-026 | Break-glass access with dual approval, time limits and post-event review | open_owner | S | Doc says nobody else can act today; the owner must name a second person and hand over sealed access. |
| P05-003 | Hardware root of trust: TPM 2.0, secure element or supported platform root | partial | M | TPM 2.0 sealing is built and tested only against swtpm/fixtures; never run on the real laptop's TPM. |
| P05-006 | TPM PCR policy, sealing/unsealing and policy-authorised firmware upgrades | partial | M | Signed PCR policy built; old signed UKIs still unseal (no expiry); firmware-upgrade re-seal flow not exercised on hardware. |
| P05-008 | UEFI Secure Boot with controlled PK/KEK/db/dbx and revocation lifecycle | partial | M | Owner keys and enrolment scripts exist; not enrolled on hardware and the dbx revocation lifecycle is untested. |
| P05-020 | Encrypted storage with TPM + PIN where appropriate | partial | M | LUKS2 with TPM + PIN is scripted and plan-tested; not run against a real TPM and disk. |
| P05-023 | Trusted independent display for amount, currency, recipient and transaction hash | partial | XL | Firmware draws the screen from the hashed bytes in an emulator; no device exists; the OS key-host window is not a trusted display. |
| P05-024 | Physical confirmation input bound to the display and signing operation | partial | XL | Button-to-sign binding is specified and emulated; no hardware button, no user-presence evidence. |
| P06-002 | Immutable/read-only root filesystem and signed system images | partial | M | /usr is read-only dm-verity with signed root hash; the image has not been booted on hardware; /etc and /var are mutable. |
| P06-003 | Signed Unified Kernel Images and measured initrd/kernel command line | partial | M | UKI with signed PCR 11 policy is configured; no signed UKI has been built and measured on a real machine. |
| P06-004 | Owner-controlled secure boot policy with revocation and recovery | partial | M | Owner PK/KEK/db tooling and recovery stick exist; enrolment and dbx revocation not exercised. |
| P06-007 | LUKS2 full-disk encryption; TPM-bound unlock with user factor | partial | M | TPM + PIN enrolment is scripted and plan-tested, not run on real hardware. |
| P06-045 | Hardware-in-the-loop tests of boot, tamper detection, update, rollback, power failure | open_owner | L | All checks ran in a container without KVM or TPM; the on-laptop list is unrun and needs the owner's hardware. |
| P07-003 | Signed OS images, signed manifests and boot-chain verification | partial | M | Signing and verify code tested with test keys; no release signed with the real appliance keys. |
| P07-007 | A/B atomic partitions with boot health checks and controlled rollback | partial | M | Slot, health-check and rollback scripts exist; never exercised on a real disk or boot. |
| P08-016 | Trusted display of exact signed transaction independent of untrusted webpage | partial | XL | SPC works only where browsers support it; the hardware key with its own display (hardware/purser-key) is unfinished. |
| P08-039 | Privileged access management, just-in-time and just-enough admin permissions | partial | S | Named scoped expiring admin keys built; owner must set ADMIN_KEYS and delete shared ADMIN_TOKEN_SHA256; platform admin has no passkey (ASVS V2.5.4, V4.3.1 fail). |
| P08-045 | Passkey browser/device matrix, virtual-authenticator tests and real hardware tests | partial | M | Virtual authenticators in browser checks; no recorded matrix on real phones, YubiKeys and Windows Hello across browsers. |
| P09-002 | TLS 1.3, legacy TLS policy, cipher suite review, certificate validation | partial | S | purseragent.com takes TLS 1.2 or later since 15 December (docs/security/domain.md); its cipher suites are not scanned yet, and the demo's workers.dev address still accepts TLS 1.0/1.1 and CBC suites (ASVS V9.1.2/3 fail). |
| P09-009 | WAF managed/custom rules with false-positive testing | partial | S | Since 15 December the domain has one WAF rule (scanners' paths blocked) and one rate limiting rule (the pilot form), docs/security/domain.md; more rules and a false-positive test are still open. |
| P10-001 | Cloud account root protection with separate hardware-backed admin identities | open_owner | S | Checklist and API checks exist; the owner must set security keys, enforce 2FA and separate admin identities on Cloudflare and GitHub. |
| P10-014 | Durable state, rollback resistance and independent checkpoint storage | partial | S | Signed checkpoints and external sink built; no sink configured (owner sets URL) so rollback resistance is not yet independent. |
| P10-015 | Cloudflare Workers/D1/R2/Durable Objects limits and production concurrency validation | partial | M | Proven on local D1 under workerd; never run against a real Cloudflare D1 database or at production limits. |
| P10-019 | Backup encryption, isolated recovery account, restore credentials, access audit | partial | M | Sealed backups and drill exist; no production restore test (ASVS V8.1.5 fail), no isolated recovery account or restore-credential audit. |
| P12-044 | Independent human review of AI-generated security reports and critical code | partial | M | A person merges every PR, but there is one maintainer and no second human reviewer for critical code or AI reports. |
| P13-029 | Bank-side final enforcement independent of application where possible | partial | M | Card limits at Airwallex and the Alta mandate enforce on the rail; payouts have no bank-side limit set (Airwallex console approvals not configured). |
| P13-047 | Sanctions/AML/KYC obligations: determine role and licensed partner responsibilities | open_owner | M | Screening code exists; whether Purser is a regulated party versus Airwallex or Alta as licensed partner needs counsel's opinion. |
| P14-006 | External immutable checkpoint storage outside primary administrator trust boundary | partial | M | Built and tested offline; no head has been published live, and the owner must pick and run the outside witnesses (Rekor, TSA, OTS, VPS). |
| P14-007 | Independent monotonic witness to detect rollback of ledger and checkpoints together | partial | M | Verifier and cosigning witness service exist; none is deployed, so a rollback of ledger plus checkpoints together is still undetectable in production. |
| P14-024 | Audit log availability, independent backups and forensic preservation | partial | M | Sealed off-site backup built and drilled on test data; not live (needs owner destination and keys), R2 documents unbacked, no forensic preservation procedure. |
| P15-006 | Per-tenant keys, data isolation and key access policy | partial | L | Sealing and session keys are not wrapped by an external KMS (ASVS V6.4.2 open); BYOK is optional and needs the owner's KMS account. |
| P15-022 | Database backups with encrypted independent storage and key custody | partial | M | Built and drilled locally; not live until the owner sets the destination, recipient key, signing key and API token, and holds the secret key offline. |
| P15-023 | Point-in-time recovery, tested restore, integrity validation and reconciliation | partial | M | D1 Time Travel and Durable Object PITR have never been rehearsed on the account; restore proven only on local test data. |
| P15-024 | Immutable/offline backups and ransomware resilience | partial | M | No object-lock or offline copy at the destination; the R2 documents bucket has no backup at all. |
| P16-002 | Mandatory phishing-resistant MFA for maintainers and administrators | partial | S | Rules and a read-only checker exist; whether the accounts use passkeys or hardware keys is not provable from any API and is unrecorded. |
| P16-005 | Require PRs, checks, independent human review and CODEOWNERS | partial | M | PR and 13 checks required; independent human review and CODEOWNERS review are not, because there is a single maintainer. |
| P16-006 | Require review of security-sensitive paths, workflow changes and dependency updates | partial | M | Threat-model gate forces a statement on sensitive paths; a CODEOWNERS review is not required and the second reviewer does not exist. |
| P16-022 | Secret scanning, push protection and historical secret remediation | partial | S | gitleaks runs in CI; GitHub native secret scanning and push protection settings are not recorded as enabled. |
| P18-008 | Manual white-box review of payment, authorization, crypto and OS trust boundaries | partial | L | Reviews done by AI and the maintainer; no independent human white-box review. |
| P18-033 | Independent penetration test with written scope and authorized environments | open_owner | XL | No outside penetration test; needs a contract, scope and budget. |
| P18-034 | Independent crypto protocol review, firmware review and hardware assessment | open_owner | XL | Only own formal models; no outside cryptographer, firmware or hardware review. |
| P21-001 | Business-owned domain and registrar with hardware MFA and recovery controls | partial | S | Rules and a read-only checker exist; the registrar's hardware MFA cannot be read by any API, and no record shows the domain (bought 6 Dec per PLAN.md) held in the business's name. |
| P21-009 | Validate sender identity using cryptographic and business verification signals | partial | S | SPF/DKIM/DMARC/ARC verdict holds an invoice for a person, tested on recorded headers; file itself says not verified against live mail. |
| P22-005 | Independent human approvals for privileged changes and sensitive financial actions | partial | L | Four eyes is enforced in code for money and policy; repository changes and platform admin actions still rest on one maintainer with no required second reviewer. |
| P22-015 | Business continuity for founder absence, key-person risk and succession | partial | M | The plan (sealed note, emergency access) is written; the owner has not set it up and no second maintainer or deputy exists. |
| P22-016 | Emergency access custody outside single-person control | partial | M | Shamir shares and a break-glass section exist; nobody but the maintainer holds access and no trusted second person is named (owner-checklist item 15). |
| P24-024 | GDPR roles, lawful basis, records, notices, rights, DPA, DPIA and transfers | partial | M | Records, DPIA draft, notice and DPA template exist; the company is registered and its papers are in docs/compliance; no DPA signed, the transfer mechanism recorded for four providers only, no lawyer review. |
| P24-030 | Determine whether Purser is technical service provider, agent, initiator or regulated service | partial | M | Documents state Purser is not a PSP and holds no client money; no legal opinion confirms its role, especially with platform on-behalf-of payouts and a platform fee. |
| P24-031 | Assess if activities trigger custody, money transmission, payment institution or e-money licensing | open_owner | M | No licensing analysis exists; the connected-accounts platform model and application fee are exactly what a counsel must assess before any real customer. |
| P24-033 | KYC/AML/sanctions responsibilities allocation with licensed partners | partial | S | Airwallex's hosted onboarding does KYC in sandbox; no written allocation of KYC/AML/sanctions duties between Purser, Airwallex and customers. |
| P24-042 | Independent penetration testing and remediation/retest documentation | open_owner | L | Only own tooling, ZAP baseline and AI reviews exist; no independent pentest is engaged (roadmap pencils Feb to May 2027) and it needs budget. |
| P25-001 | Register legal entity; verify structure, beneficial ownership and tax obligations | open_owner | M | The company is registered; its papers are in docs/compliance. Open: whether a BV is needed, and the tax side. Needs the owner and an adviser. |
| P25-007 | Validate demand via interviews, design partners and signed pilot agreements | open_owner | L | Two finance conversations, no pilots, no letters of intent, no revenue (as the model page itself says). |
| P25-013 | Legal counsel review of terms, DPA, privacy notice, pilot agreement and liability | open_owner | M | All drafts are unreviewed by a lawyer and signed with nobody. |
| P25-019 | Production infrastructure, domain, certificates, WAF, monitoring, secrets, env separation | partial | L | app.purseragent.com runs on test money since 16 December with its domain, certificates, database and secrets, probed every five minutes (docs/cloud.md, docs/ops/slo.md); open: a staging environment, the real-money keys and the owner's steps in docs/security/owner-actions.md. |
| P25-021 | Real two-person approval, operational key custody and recovery arrangements | partial | M | Four eyes and key recovery are built and tested with test keys; no second real approver or custody holder exists. |
| P25-027 | Daily financial reconciliation with accountable reviewer and exception SLA | partial | S | Hourly automated reconciliation with alerts exists; no named accountable reviewer or exception-resolution SLA. |
| P25-034 | Pilot scope: flows, transaction limits, named approvers, duration, exit, success metrics | partial | S | Template has Annex A as a blank; no scope, limits, approvers or metrics defined for any actual pilot. |
| P26-005 | Critical unresolved risks fixed or accepted by qualified independent party before launch | partial | M | Open and accepted risks are listed; acceptance is by the maintainer alone, with no qualified independent sign-off. |
| P26-008 | Hybrid authorization tested end to end including loss, recovery, downgrade, real device | partial | M | Loss, recovery and downgrade tested in software with virtual authenticators; no real device interaction (Secure Enclave app, Purser Key) yet. |
| P26-011 | Cross-tenant authorization tests pass on real deployment configuration | partial | S | Tenant scoping is tested on local D1 under workerd; never run against a real Cloudflare deployment's configuration. |
| P26-012 | Two genuine human approvers tested when dual control is promised | partial | S | Four-eyes tested with test keys; no two real humans have approved on real devices. |
| P26-014 | Production secrets, WAF, monitoring, audit export and recovery verified live without exposing secrets | partial | L | app.purseragent.com runs with its secrets set in Cloudflare and is probed every five minutes; the live check of the edge rules, the monitoring, the audit export and recovery is still to be made and written up. |
| P26-017 | Legal counsel resolves applicable licensing, privacy, contractual and regulatory obligations | open_owner | L | No counsel engaged; overlaps P24-030, P24-031 and P25-013, and gates any real customer. |
| P26-018 | Signed customer pilot agreement and defined permitted money flows and limits | open_owner | M | Only a template; no customer, signature, money flows or limits defined. |
| P26-019 | Production support, incident response, daily reconciliation and emergency stop available | partial | M | Emergency stop, incident plan and hourly reconciliation exist in code and docs; no staffed support, on-call or accountable reconciler for production. |
| P26-021 | Controlled pilot acceptance criteria satisfied before broad production rollout | open_owner | L | The agreement reviewed by a lawyer and signed with a company, and the company's own run of A1-A7 on its sandbox: the owner's. |
| X-PLAN-049 | Log shipping to a sink (#590) | partial | S | Shipping code is built and tested; LOG_SINK_URL and token are not set and no sink account exists. |
| X-PLAN-079 | Legal entity (BV, KvK), bank account, VAT number, insurance | open_owner | M | The company is registered; its papers are in docs/compliance. There is no BV, and the bank account, VAT number and insurance are not on record here. |
| X-PLAN-080 | Legal counsel on whether payment instruction needs a licence (PSD2 / DNB) | open_owner | M | Only Purser's own reading that it is not a PSP; no legal opinion obtained. |
| X-PLAN-081 | Terms of service, privacy notice, DPA and sub-processor list, lawyer-reviewed and signed | partial | M | Drafted only; not reviewed by a lawyer or signed. |
| X-PLAN-083 | A test company registered end to end in production Purser Cloud, one small real payment | partial | L | Sandbox end-to-end runs exist and Purser Cloud runs at app.purseragent.com on test money; no test company registered end to end there is on record: no KYB, no second approver, no real payment. |
| X-PLAN-084 | Signed pilot agreement naming flows and limits, plus acceptance criteria | partial | M | The agreement reviewed by a lawyer and signed with a company, and the company's own run of A1-A7 on its sandbox: the owner's. |
| X-PLAN-085 | purser-cloud deployed for the first time (D1 id, migrations, R2, queues, app.purseragent.com) | partial | M | Runs at app.purseragent.com for pilots on test money, with its D1 database, migrations and queues (docs/cloud.md); R2 is not enabled, so documents are kept in D1. |
| X-PLAN-086 | Production secrets set (checkpoint, enrolment seal with re-seal, session, ADMIN_KEYS, KMS, log sink, backups) | partial | S | app.purseragent.com runs with its secrets set in Cloudflare (docs/go-live.md), and the re-seal job exists; the rest of this list is the owner's (docs/security/key-management.md, docs/security/owner-actions.md). |
| X-PLAN-088 | Production Airwallex account, keys only in a KMS, written production permission | open_owner | M | Sandbox only; no production account, permission letter or KMS-held key. |
| X-PLAN-090 | Day-one operations: status page, on-call, daily reconciliation, emergency stop drill, off-site backups, restore | partial | M | Probe, SLO, reconciliation and backup workflow exist; no status page, on-call rota, emergency-stop drill or restore rehearsal on production. |
| X-PLAN-091 | Airwallex production connection (payouts, FX, accounts through the platform) | open_owner | L | Sandbox only; production access needs the owner and Airwallex. |
| X-PLAN-106 | External penetration test of the production configuration, with retest (P26-015) | open_owner | L | Needs a contracted tester; what runs at app.purseragent.com is on test money. |
| X-PLAN-107 | Real run: two approvers, cross-tenant tests, restore and retry without double payment (P26-011/012/013) | open_owner | L | Tests exist on local D1 and fakes; none on a real deployment with two real people. |
| X-591-045 | Solo 2 as FIDO2 key for login, unlock, sudo and approvals; spare key; TPM plus PIN disk | partial | L | Enrolment scripts for FIDO2 and TPM+PIN exist; not tested on a real Solo 2 (arrives 17 Dec); ML-DSA waits on firmware. |
| X-591-071 | Pilot: separate tenant isolated from the demo; pilot CFO enrols a passkey | partial | M | Tenant isolation exists and app.purseragent.com runs apart from the demo since 16 December; no pilot company's CFO has enrolled a passkey there on record. |

Everything else, by section and priority, is in [tracker.json](tracker.json).
