# Master checklist: the tracker

The state of every item of the master checklist, as triaged on 10 December 2026 against `main` at `b4dded07`: the 887
items of [checklist.md](checklist.md), the items added in [PLAN.md](PLAN.md) (`X-PLAN-nnn`) and the extras recorded in
issue #591 (`X-591-nnn`). One row per item, with its evidence, its gap, who does it, a priority and an effort, in
[tracker.json](tracker.json).

**How it was made, and what it is not.** Five read-only agents each triaged one slice from the repository; every
evidence path they cited was then checked to exist (three were corrected). A status is that triage's judgement, not a
sign-off: a `done` is re-checked when its item is worked on, and nothing is ticked on a document's claim alone.

## Counts

| Status | Items |
|---|---|
| done | 357 |
| partial | 514 |
| open_code | 93 |
| open_owner | 78 |
| open_partner | 9 |
| not_applicable | 33 |
| duplicate | 23 |
| **total** | **1108** |

Who does the open and partial ones: code (a pull request here) 357, of which P1 42,
P2 191, P3 124; the owner 257, of which P1
88; outside parties 15;
later (not before a pilot) 66.

## P1 for code: built first, PR by PR

| Id | Item | Status | Effort | Gap |
|---|---|---|---|---|
| X-PLAN-109 | Ask Purser reads the company's own data, read-only, tenant-scoped, each call audited | open_code | L | No tenant-scoped tools or audit logging for a signed-in company. |
| P01-013 | Blast-radius analysis per tenant, credential, service and payment rail | partial | M | Blast radius is told per attack and per key runbook; no table of what each credential or tenant breach reaches. |
| P02-014 | Canonical encoding: deterministic CBOR/COSE or standardised JSON canonicalisation | partial | M | Several separate canonicalisers exist (keylog, approve, redteam); RFC 8785 is verified in Dafny but not one shared module. |
| P02-024 | Rotation, expiry, revocation, compromise recovery and crypto migration | partial | M | The page lists what it does not do yet; rotation is not wired for every key and none has run in production. |
| P03-018 | PQC key enrollment, rotation, revocation and recovery without a classical bypass | partial | M | Rotation and key log exist; recovery of a lost PQ leg and automatic rotation are not wired, no live log. |
| P04-001 | Full key lifecycle: generation, registration, activation, use, rotation, suspension, revocation, destruction | partial | M | Policy covers all stages; suspension and destruction are not enforced in code or logged for most root keys. |
| P04-003 | Per-tenant data encryption keys and envelope encryption with KEK/DEK separation | partial | L | One Worker secret seals all companies' fields; per-tenant KEK/BYOK is built but not wired (ASVS V6.4.2 open). |
| P04-017 | Secret vault, dynamic credentials and short-lived access tokens | partial | L | Secrets live in Worker secrets and env vars; RELAY_TOKEN and the sync key are long-lived; no vault or dynamic credentials. |
| P04-018 | Secret scanning in repo, CI, artifacts, logs, images, mobile apps and backups | partial | M | Repo and history are scanned; built images, release artifacts, logs and backups are not. |
| P04-019 | No hardcoded secrets or credentials in frontend/client SDKs | partial | S | Pattern scan only; no dedicated check of built browser bundles and SDK packages for secret material. |
| P06-022 | Sandbox untrusted invoice/PDF/browser workloads with resource caps | partial | M | Disposable-VM PDF adapter exists but is not installed in the process that reads invoices (listed follow-up). |
| P06-025 | Dedicated trusted approval UI and secure attention/confirmation mechanism | partial | L | Key-host window is compared by the person; no secure-attention sequence and no trusted display (Purser Key unbuilt). |
| P06-046 | Accessible approval UI, multilingual canonical display, decimal and Unicode ambiguity tests | partial | M | Web UI is axe-checked and terms rendering is verified; the OS/device approval screen has no multilingual or screen-reader test. |
| P07-008 | Security-version monotonicity and anti-rollback state outside mutable disk | partial | M | Version floor lives on disk (software check); old signed UKIs still unseal; no TPM NV counter. |
| P07-017 | Attestation after every update, configuration change and recovery | partial | M | Quote on request only; the laptop's timer and post-update/config/recovery triggers are not units in the image. |
| P07-020 | Lost/stolen device lockdown and re-enrollment with dual authorization | partial | M | Lost report revokes keys and wipes; re-enrolment needs dual authorisation and the Cloud/phone page and N3 endpoint are open. |
| P07-023 | Rollback of application data without rollback of payment idempotency/revocation state | partial | M | Request ids from key and bill make a replay safe at the bank; revocation state after a restore and an old-plan backup are open risks. |
| P08-014 | Bind purpose, tenant, payee, bank details, amount, currency, expiry, policy version, rail, nonce | partial | M | Terms are per-kind; no single test shows tenant and policy version are in every kind's signed terms (proposal_id and expires_at are). |
| P08-015 | Sign full financial context incl. fee/FX/attempt; avoid ambiguous representation | partial | M | Fee and FX are checked at execution, but not shown to be inside every signed terms kind; attempt counter not in terms. |
| P08-030 | Revoke old sessions, credentials, invites, API keys, delegations after recovery | partial | M | No test shows a completed recovery also revokes the lost owner's other passkeys, derived API keys, pending invites and delegations. |
| P10-007 | No shared privileged long-lived platform tokens in tenant runners | partial | L | In this build the tenant's runner holds Purser's platform key; needs a Purser-held service that signs bindings. |
| P10-008 | Dedicated payment execution service and restricted rail credentials | partial | L | Execution guard and role-scoped keys exist but run inside the runner; no isolated execution service in Cloud holding the rail credentials. |
| P10-010 | Test cross-tenant isolation across every route, role, export, backup, recovery path | partial | M | Route matrix exists; no matrix covering each role, staged export, backup/restore and recovery path. |
| P13-006 | Currency exponent validation and FX quote expiry, rate, slippage limits | partial | M | Single-use quote and expiry handled; payouts assume two decimals (no zero/three-decimal currencies) and no explicit slippage limit. |
| P13-030 | Provider credentials isolated in restricted execution service; no arbitrary agent access | partial | L | Role-scoped keys held by the runner, not in an isolated service; platform key sits in the tenant runner (go-live: Open). |
| P19-012 | Prove money arithmetic, bounds and deterministic request ID properties | partial | M | Money, limit and terms proven in Dafny; request-id derivation (src/payouts/requestId.ts) is modelled abstractly, not proven. |
| P23-019 | Independent review before introducing experimental primitives into money-moving path | partial | S | Experimental primitives are off by default and off the money path with kill switches; the rule that an independent review must precede enabling one is not writt |
| X-591-008 | Each agent sandboxed with granted tools and folders, time and token budget, kill switch | partial | L | Firecracker sandbox covers defense research only; no per-agent budgets or kill switch for the other agents. |
| X-591-010 | Text an agent reads is data; an agent that read untrusted text does not act | partial | M | Rule lives in Sentinel Guard and the typed catalogue; not enforced for new agent types that read web, mail or repositories. |
| X-591-014 | Brain security: sealed at rest, no secrets or other company data, poisoning defence, export, private kept out of git | partial | M | Disk encryption only; no code check blocking secrets or personal data before a note is written and no untrusted-note marking. |
| X-591-019 | Data minimisation: no personal data or account numbers to a model beyond need | partial | M | No keys in prompts is held; no tested rule stripping personal data and account numbers before every model call. |
| X-591-072 | Pilot: invoices in (upload or mailbox), agents propose, payment in the Airwallex sandbox | partial | M | Works in sandbox and test companies; not run on a deployed pilot tenant. |
| X-591-100 | Approval screen hierarchy: amount, payee and exact terms first, signed terms unchanged | partial | M | Approval page shows and signs the terms; the redesign for hierarchy is not done and its integrity test must stay green. |
| X-591-102 | Mobile-first CFO approval | partial | M | Phone approval and a PWA exist; no mobile-first redesign or phone-width review of the approval page. |
| X-PLAN-002 | ASVS V2.5.4/V4.3.1/V2.2.4: platform admins by name, each with a passkey | partial | M | Named, scoped, expiring admin keys exist, but platform routes still take a bearer key (no passkey) and the legacy ADMIN_TOKEN_SHA256 still works; the owner must |
| X-PLAN-029 | The post-quantum leg required by default, absence the recorded exception | partial | M | Required for new companies and in force once a leg is bound; existing companies and passkeys without PRF stay optional; refusal exists, a recorded-exception flo |
| X-PLAN-053 | Automatic response: pause payments on an alarm | partial | M | Per-agent pause exists; no alarm from Sentinel or health that pauses all payments automatically. |
| X-PLAN-062 | Out-of-band confirmation of a new IBAN | partial | S | Passkey-signed call-back hold exists but payee.callback_verify is off by default and not forced for a new or changed IBAN. |
| X-PLAN-087 | Separation of production, public /try and development (no shared database, key, secret) | partial | M | Try and production configs are separate files with separate D1 ids, but production does not exist and no test proves the three share nothing. |
| X-PLAN-098 | One Security settings area per company; loosening needs fresh passkey, second person above threshold | partial | L | Posture page is read-only; settings are scattered; the second-person rule and owner notice cover only some changes. |
| X-PLAN-099 | Security settings: approvals (limits per agent/card/payee, four eyes, cooling-off, SPC, PQ leg) | partial | L | Limits live in the runner's CFO policy, not in Cloud settings; cooling-off, device-bound-only and SPC threshold are not per-company Cloud settings. |
| X-PLAN-113 | Ask Purser safety: red team incl. Ask, output checks, per-company quotas, kill switch, OWASP assessment | partial | M | Per-address limits, screening and a demo kill switch exist; no per-company or per-person quotas, link and account-number output check, weekly red team of Ask, o |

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
| P08-039 | Privileged access management, just-in-time and just-enough admin permissions | partial | S | Named scoped expiring admin keys built; owner must set ADMIN_KEYS and delete shared ADMIN_TOKEN_SHA256; platform admin has no passkey (ASVS V2.5.4, V4.3.1 fail) |
| P08-045 | Passkey browser/device matrix, virtual-authenticator tests and real hardware tests | partial | M | Virtual authenticators in browser checks; no recorded matrix on real phones, YubiKeys and Windows Hello across browsers. |
| P09-002 | TLS 1.3, legacy TLS policy, cipher suite review, certificate validation | partial | S | workers.dev accepts TLS 1.0/1.1 and CBC suites (ASVS V9.1.2/3 fail); needs a custom domain with minimum TLS 1.2 and AEAD-only. |
| P09-009 | WAF managed/custom rules with false-positive testing | open_owner | S | No Cloudflare WAF rules set in front of the Worker (needs a custom domain and dashboard action); only in-Worker limits and the rate-limit binding. |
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
| P21-001 | Business-owned domain and registrar with hardware MFA and recovery controls | partial | S | Rules and a read-only checker exist; the registrar's hardware MFA cannot be read by any API, and the domain (bought 6 Dec per PLAN.md) is held by a private pers |
| P21-009 | Validate sender identity using cryptographic and business verification signals | partial | S | SPF/DKIM/DMARC/ARC verdict holds an invoice for a person, tested on recorded headers; file itself says not verified against live mail. |
| P22-005 | Independent human approvals for privileged changes and sensitive financial actions | partial | L | Four eyes is enforced in code for money and policy; repository changes and platform admin actions still rest on one maintainer with no required second reviewer. |
| P22-015 | Business continuity for founder absence, key-person risk and succession | partial | M | The plan (sealed note, emergency access) is written; the owner has not set it up and no second maintainer or deputy exists. |
| P22-016 | Emergency access custody outside single-person control | partial | M | Shamir shares and a break-glass section exist; nobody but the maintainer holds access and no trusted second person is named (owner-checklist item 15). |
| P24-024 | GDPR roles, lawful basis, records, notices, rights, DPA, DPIA and transfers | partial | M | Records, DPIA draft, notice and DPA template exist; no DPA signed, no transfer mechanism, no lawyer review, and the controller is a private person with no entit |
| P24-030 | Determine whether Purser is technical service provider, agent, initiator or regulated service | partial | M | Documents state Purser is not a PSP and holds no client money; no legal opinion confirms its role, especially with platform on-behalf-of payouts and a platform  |
| P24-031 | Assess if activities trigger custody, money transmission, payment institution or e-money licensing | open_owner | M | No licensing analysis exists; the connected-accounts platform model and application fee are exactly what a counsel must assess before any real customer. |
| P24-033 | KYC/AML/sanctions responsibilities allocation with licensed partners | partial | S | Airwallex's hosted onboarding does KYC in sandbox; no written allocation of KYC/AML/sanctions duties between Purser, Airwallex and customers. |
| P24-042 | Independent penetration testing and remediation/retest documentation | open_owner | L | Only own tooling, ZAP baseline and AI reviews exist; no independent pentest is engaged (roadmap pencils Feb to May 2027) and it needs budget. |
| P25-001 | Register legal entity; verify structure, beneficial ownership and tax obligations | open_owner | M | No company is registered; the controller is a private person (no KvK number). Needs the owner and an adviser. |
| P25-007 | Validate demand via interviews, design partners and signed pilot agreements | open_owner | L | Two finance conversations, no pilots, no letters of intent, no revenue (as the model page itself says). |
| P25-013 | Legal counsel review of terms, DPA, privacy notice, pilot agreement and liability | open_owner | M | All drafts are unreviewed by a lawyer and signed with nobody. |
| P25-019 | Production infrastructure, domain, certificates, WAF, monitoring, secrets, env separation | open_owner | L | No production deployment; WAF rules, external monitor account, own domain and production secrets are open owner steps. |
| P25-021 | Real two-person approval, operational key custody and recovery arrangements | partial | M | Four eyes and key recovery are built and tested with test keys; no second real approver or custody holder exists. |
| P25-027 | Daily financial reconciliation with accountable reviewer and exception SLA | partial | S | Hourly automated reconciliation with alerts exists; no named accountable reviewer or exception-resolution SLA. |
| P25-034 | Pilot scope: flows, transaction limits, named approvers, duration, exit, success metrics | partial | S | Template has Annex A as a blank; no scope, limits, approvers or metrics defined for any actual pilot. |
| P26-005 | Critical unresolved risks fixed or accepted by qualified independent party before launch | partial | M | Open and accepted risks are listed; acceptance is by the maintainer alone, with no qualified independent sign-off. |
| P26-008 | Hybrid authorization tested end to end including loss, recovery, downgrade, real device | partial | M | Loss, recovery and downgrade tested in software with virtual authenticators; no real device interaction (Secure Enclave app, Purser Key) yet. |
| P26-011 | Cross-tenant authorization tests pass on real deployment configuration | partial | S | Tenant scoping is tested on local D1 under workerd; never run against a real Cloudflare deployment's configuration. |
| P26-012 | Two genuine human approvers tested when dual control is promised | partial | S | Four-eyes tested with test keys; no two real humans have approved on real devices. |
| P26-014 | Production secrets, WAF, monitoring, audit export and recovery verified live without exposing secrets | open_owner | L | No production exists; WAF, external monitor and production secrets are open, and nothing can be verified live yet. |
| P26-017 | Legal counsel resolves applicable licensing, privacy, contractual and regulatory obligations | open_owner | L | No counsel engaged; overlaps P24-030, P24-031 and P25-013, and gates any real customer. |
| P26-018 | Signed customer pilot agreement and defined permitted money flows and limits | open_owner | M | Only a template; no customer, signature, money flows or limits defined. |
| P26-019 | Production support, incident response, daily reconciliation and emergency stop available | partial | M | Emergency stop, incident plan and hourly reconciliation exist in code and docs; no staffed support, on-call or accountable reconciler for production. |
| P26-021 | Controlled pilot acceptance criteria satisfied before broad production rollout | open_owner | L | No pilot exists and no acceptance criteria are defined (see P25-034 and P25-035). |
| X-591-045 | Solo 2 as FIDO2 key for login, unlock, sudo and approvals; spare key; TPM plus PIN disk | partial | L | Enrolment scripts for FIDO2 and TPM+PIN exist; not tested on a real Solo 2 (arrives 17 Dec); ML-DSA waits on firmware. |
| X-591-071 | Pilot: separate tenant isolated from the demo; pilot CFO enrols a passkey | partial | M | Tenant isolation exists; no pilot tenant created because Cloud is not deployed. |
| X-PLAN-049 | Log shipping to a sink (#590) | partial | S | Shipping code is built and tested; LOG_SINK_URL and token are not set and no sink account exists. |
| X-PLAN-079 | Legal entity (BV, KvK), bank account, VAT number, insurance | open_owner | M | No record in the repository; the owner is described as registered as a company but bank, VAT and insurance are not shown. |
| X-PLAN-080 | Legal counsel on whether payment instruction needs a licence (PSD2 / DNB) | open_owner | M | Only Purser's own reading that it is not a PSP; no legal opinion obtained. |
| X-PLAN-081 | Terms of service, privacy notice, DPA and sub-processor list, lawyer-reviewed and signed | partial | M | Drafted only; not reviewed by a lawyer or signed. |
| X-PLAN-083 | A test company registered end to end in production Purser Cloud, one small real payment | partial | L | Sandbox end-to-end runs exist; nothing in production: no KYB, no second approver, no real payment, Cloud not deployed. |
| X-PLAN-084 | Signed pilot agreement naming flows and limits, plus acceptance criteria | partial | M | Template only; not reviewed or signed; acceptance criteria not written. |
| X-PLAN-085 | purser-cloud deployed for the first time (D1 id, migrations, R2, queues, app.purseragent.com) | open_owner | M | Placeholder D1 id; never deployed; owner must create D1, R2, queues and the domain route. |
| X-PLAN-086 | Production secrets set (checkpoint, enrolment seal with re-seal, session, ADMIN_KEYS, KMS, log sink, backups) | partial | S | Re-seal job exists; no production secret is set because nothing is deployed; KMS signer, log sink and alert channels unset. |
| X-PLAN-088 | Production Airwallex account, keys only in a KMS, written production permission | open_owner | M | Sandbox only; no production account, permission letter or KMS-held key. |
| X-PLAN-090 | Day-one operations: status page, on-call, daily reconciliation, emergency stop drill, off-site backups, restore | partial | M | Probe, SLO, reconciliation and backup workflow exist; no status page, on-call rota, emergency-stop drill or restore rehearsal on production. |
| X-PLAN-091 | Airwallex production connection (payouts, FX, accounts through the platform) | open_owner | L | Sandbox only; production access needs the owner and Airwallex. |
| X-PLAN-106 | External penetration test of the production configuration, with retest (P26-015) | open_owner | L | Needs a contracted tester and a deployed production configuration. |
| X-PLAN-107 | Real run: two approvers, cross-tenant tests, restore and retry without double payment (P26-011/012/013) | open_owner | L | Tests exist on local D1 and fakes; none on a real deployment with two real people. |

Everything else, by section and priority, is in [tracker.json](tracker.json).
