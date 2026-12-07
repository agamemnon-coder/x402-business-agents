# The master checklist: the plan

The owner's list of 887 security and business items in 26 domains (`checklist.md`, 6 December 2026), and the items
added in the same conversation. All of it is to be done: what code can do is built, the rest is recorded with who
does it. No item is ticked without evidence (the list's own rule, P26-001 to P26-003 and P26-022).

## How it is worked

1. **Triage, all 887 items.** Each gets the list's own status (`unknown`, `not applicable`, `design`,
   `implemented`, `tested`, `deployed`, `independently verified`), the evidence (code, test, run, record), the owner
   and the residual risk, in `tracker.json` with a test that checks every evidence link. Who does it:
   - built here (code, tests, records, through a pull request the owner merges);
   - the owner (an account, a domain, a key, hardware, a merge);
   - external (an assessor, a partner, legal counsel, a certification body);
   - not applicable, with the reason (P26-002).
2. **The open-source projects and links of each domain are read.** One is adopted only where it is needed,
   maintained and pinned; each one not adopted gets its reason in the tracker. Adding all of them would widen the
   supply chain, not narrow it.
3. **Built domain by domain**, each pull request with tests, the money-path review where it applies, and records.
4. **At the end:** counts of what stood, what was built, what waits on the owner, what is external, what does not
   apply.

## Items added beyond the 887

### OWASP ASVS 4.0.3: the open rows (asvs-l2.md, asvs-l3.md)

| Row | What closes it | Who |
|---|---|---|
| V1.2.4 | Step-up on the remaining paths (local runner pages, recovery) | here |
| V2.5.4, V4.3.1, V2.2.4 (L3) | Platform admins by name, each with a passkey, instead of one bearer key | here, then the owner sets `ADMIN_KEYS` |
| V2.10.1 | Short-lived signed service tokens with rotation instead of `RELAY_TOKEN`; the sync key rotated automatically | here |
| V6.4.2 | Envelope encryption: session and sealing keys wrapped by an external KMS | here, the owner's KMS account |
| V8.3.6 | Best effort in JavaScript: zero byte arrays after use, non-extractable WebCrypto keys only; residual risk recorded | here |
| V9.1.2, V9.1.3 | The custom domain `purseragent.com` (bought 6 Dec 2026), minimum TLS 1.2, modern ciphers, then the scan again | owner (done in the dashboard) and here |
| V13.3.1 | Re-assess: UBL 2.1 XSD validation exists since 5 Dec 2026 | here |
| V2.2.5 (L3) | `private_key_jwt` where a provider offers it, or OIDC off in production (then not applicable) | here |
| V8.1.5 (L3) | D1 Time Travel restore rehearsed on the account | owner, with the script |

### OWASP ASVS 5.0 (2025)

A full self-assessment at L1 to L3, and the gaps it adds closed. ASVS has no level above 3.

### Standards above ASVS L3

OpenSSF Gold (needs a second maintainer), SLSA L3 (L4 needs hermetic builds), NIST CSF 2.0 / SP 800-53 mapping,
ISO 27001 / SOC 2 preparation (the audit is external), PCI DSS 4.0 scope if card data is ever handled, DORA and PSD2 SCA
mapping, FIPS 140-3 / Common Criteria (a lab, external), CNSA 2.0 timeline, OWASP Top 10 for LLM and agentic AI.

### Further post-quantum

SLH-DSA for root and long-lived keys; LMS/XMSS (SP 800-208) for firmware and OS image signing; ML-KEM-1024 / ML-DSA-87
where CNSA 2.0 asks; a second KEM family beside lattices (HQC or Classic McEliece); threshold ML-DSA for the bank-key
quorum; the PQ passkey in hardware (Solo 2) instead of an extension; PQ-signed releases; PQ TLS end to end on the
custom domain.

### December 2026: AI-found weaknesses, and what moves first

Sources: the NSA's call of 2 December 2026 for an immediate transition to post-quantum cryptography; the joint
statement of Anthropic and OpenAI of 5 December 2026 (weaknesses in widely deployed cryptography found while testing
unreleased models, not affecting NIST's post-quantum standards, not an immediate threat, details withheld; both
migrating their own systems by the first half of 2027); Anthropic's four lattice papers of 30 November 2026 with their
Lean 4 formalization (`anthropics/formal-math`, `lattices/`; paper 1: a "galactic" quasi-polynomial quantum algorithm
for search Module-LWE, impractical, no better classical attack, unstructured lattices untouched); Shafi Goldwasser in
Fortune, 4 December 2026. Purser does not speculate on what the withheld findings affect.

What moves first:
- **A second family beside structured lattices.** ML-KEM and ML-DSA both rest on module lattices: SLH-DSA (hash-based)
  for root and long-lived signatures, and FrodoKEM (unstructured LWE) or Classic McEliece / HQC (code-based) as a
  second KEM, combined so that breaking one family is not enough.
- **The post-quantum leg required by default**, not opt-in: an approval without its ML-DSA signature becomes the
  recorded exception, since the classical side is where new weaknesses may be.
- **A migration timeline like the NSA asks:** approvals, the audit chain and the notaries' keys fully hybrid before the
  first quarter of 2027, everything else before the first half of 2027, each step dated in the CBOM.
- **A crypto threat watch in Sentinel:** a record of advisories and publications (NSA, CISA, NIST, the Cryptography
  Incident Review Group, research such as the papers above) mapped to the algorithms they touch; one that touches an
  algorithm Purser uses turns that layer to attention until it is assessed.
- **Formal verification as Anthropic did it:** their Lean 4 work is a research artifact (not maintained), not a
  dependency; its method supports the item on proving the money path.

### Purser Security's two packages, published properly

`packages/pq-webauthn` (verify ML-DSA passkeys per RFC 9964 beside ES256, with a hybrid policy that refuses a
downgrade) and `packages/pq-scan` (a repository's cryptography as a CycloneDX 1.6 CBOM, a post-quantum readiness
report against NIST IR 8547, SARIF for code scanning): each published to npm with provenance (npm `--provenance`
from GitHub Actions), semantic versions, a changelog, API docs, examples, a security policy, its own tests and
interop vectors in CI, and a page on purseragent.com. The first step if Purser Security is later run as its own line.

### Beyond post-quantum

Signatures from three families (lattice, hash, code); a STARK/ZK proof per payment that the guard decided correctly;
formal verification of the whole money path (Lean or Dafny); the engine in a TEE with attestation; FHE/MPC limit checks
with partners; no single key anywhere (threshold); a transparency log for every approval. QKD is out of scope (it needs
fibre and hardware Purser does not have).

### Other security

Web and edge: Trusted Types and SRI everywhere, DNSSEC, CAA, Certificate Transparency monitoring, WAF and bot rules
tuned per route, SPF/DKIM/DMARC (SPF `-all`, DMARC `p=reject` and a null MX set on 6 Dec 2026). Operations: log
shipping to a sink (#590), detection rules, honeytokens and canaries, monthly automatic gamedays, automatic response
(pause payments on an alarm). Supply chain: SLSA L3 provenance, reproducible guard-core, signed commits and push
protection, the signed Purser OS image, the Rust advisories, a GitHub Actions deploy behind a `production` environment
approval (instead of Cloudflare Builds). Fraud: Verification / Confirmation of Payee, a per-supplier anomaly model, an
out-of-band confirmation of a new IBAN. AI and agents: behaviour monitoring, signed provenance of each model answer, a
wider red team (relay, MCP, OS). Purser OS and hardware: the four bugs found in the VM on 6 Dec 2026 (purser-desk
fails without credentials, `sentinel.json` not in the image, writes under `/usr` at start, presets and icons for an
existing user) with a test that starts the desk on a read-only `/usr`; runtime detection into the Status panel; the
Cardputer board glue; the Solo 2 with an ML-DSA passkey; measured boot with remote attestation.

### The domain `purseragent.com` (bought 6 Dec 2026)

Done by the owner: DNSSEC enabled, SSL Full (strict), minimum TLS 1.2, TLS 1.3, Always Use HTTPS, SPF `-all`, DMARC
`p=reject`, null MX, `purseragent.com` and `www` on the kit11 Worker. Here: `try.purseragent.com` for purser-try with
the passkey relying party moved, the domains in the wrangler configs, redirects from the `workers.dev` hosts,
`purseragent.com` as the canonical host and sitemap, every link in the repository, the TLS scan again, CAA, then HSTS
preload once everything runs there.

### Production-ready: from test money to a first real company

Read critically: today Purser moves test money only (the Airwallex sandbox, Alta testnet), and `purser-cloud` (the
production Worker) has never been deployed. Everything below stands between that and a first company paying a real
supplier. `docs/go-live.md` keeps the item-by-item status; this list is what still has to happen, by whom.

**The company behind Purser (owner, external)**
- A legal entity (a BV, registered with the KvK), its bank account, its VAT number, insurance (professional and cyber
  liability).
- Legal counsel on the regulatory question first: Purser instructs payments from the customer's own Airwallex account.
  Whether that needs a licence (PSD2 payment initiation, DNB) or stays a software tool decides the whole setup.
- Terms of service, privacy notice, data processing agreement and a sub-processor list, reviewed by a lawyer and signed
  (drafted, not reviewed: `docs/go-live.md`).
- The trademark "Purser" checked at EUIPO and BOIP (classes 9 and 36), and registered if free.

**A test company, registered end to end (owner and here)**
- A first pilot or test company registered in production Purser Cloud the way a customer would: sign-up, verification
  of the company (KYB), the owner's passkey, a second approver with their own passkey, the CFO's limits, four eyes, its
  own Airwallex connection, then one small real payment to a known supplier, reconciled and closed in the books.
- A signed pilot agreement that names the permitted money flows and limits (P26-018), and the acceptance criteria
  before any wider rollout (P26-021).

**Purser Cloud production (here, then the owner deploys and sets secrets)**
- `purser-cloud` deployed for the first time: its D1 database created (the wrangler id is still the placeholder
  `SET-AFTER-wrangler-d1-create`), migrations applied, R2 and queues created, on `app.purseragent.com`.
- Its secrets set: `PURSER_CLOUD_CHECKPOINT_KEY`, `PURSER_ENROLMENT_SEAL_KEY` (with a re-seal step built first),
  `SESSION_SECRET`, `ADMIN_KEYS` (named admins, each with a passkey), the KMS signer, the log sink, the backup keys, the
  alert channels.
- Separation of environments: production, the public /try and development share no database, key or secret.
- The production Airwallex account (owner, with Airwallex), its keys only in a KMS, never reachable by an agent, MCP or
  the public demo (P26-009); production permission from Airwallex confirmed in writing (P26-016).
- Mail on the domain: Email Routing, DKIM, SPF and DMARC changed from "no mail" to Purser's sender.
- Operations from day one: the status page, on-call (the owner's ntfy at least), the daily reconciliation, the
  emergency stop drilled, backups off site, a restore rehearsed on the production database.

**Connections a company needs (here, partner access by the owner)**
- Airwallex production (payouts, FX, accounts through the platform), Alta mainnet only once its finality evidence is
  verified (BLS signatures), Peppol through an access point for e-invoices, camt.053 bank statements, the accounting
  systems customers use (Exact Online, Twinfield, Xero, QuickBooks, AFAS), single sign-on (Microsoft Entra, Google),
  webhooks and the evidence sink for the customer's own systems.

**Purser Cloud upgraded with every Purser Security setting (here)**

One Security settings area per company, each change that loosens needing a fresh passkey and, above the company's
threshold, a second person; each change in the audit log and shown to every owner:
- approvals: limits per agent, card and payee kind, four eyes and its threshold, the cooling-off window, device-bound
  keys only, browser-confirmed (SPC) above an amount, the post-quantum leg (bind, rotate, require);
- access: step-up, API keys that only propose, the IP allowlist, sessions and their length, named admins, SSO;
- fraud: new-payee and changed-IBAN checks, Verification of Payee, the anomaly thresholds, out-of-band confirmation;
- notaries and evidence: which notaries co-sign, the witness, key transparency, the evidence sink and webhook;
- monitoring: alert channels, the log sink, the uptime and SLO view, Sentinel's scores for this company;
- data: region, retention, export, erasure, backups and restore;
- the company's security posture on one page: what is on, what is off, and what each off setting leaves open.

**Proof before go-live (external)**
- An external penetration test of the production configuration, with a retest (P26-015).
- Two real people as approvers in a real run (P26-012), cross-tenant tests on the real deployment (P26-011), restore
  and retry without a double payment (P26-013).
- No public claim beyond what a dated record shows (P26-003, P26-022).

### Ask Purser: a strong upgrade (here)

Today (`cloud/src/ask/`): a public chat and an in-app panel; questions screened in code first; answers from a keyword
search over a generated knowledge pack; read-only tools over the demo company only; attachments checked and never
stored; answer cards for invoices; any money action only opens the page where the CFO approves with a passkey.

The upgrade, keeping every one of those limits:
- **The company's own data, read-only:** in a signed-in company, Ask Purser reads that company's invoices, payments,
  approvals, policy, books and Sentinel posture through tools scoped by the tenant id, each tool call in the audit log;
  never another company's, never a secret, never an action.
- **Better answers:** retrieval by meaning (embeddings) beside the keyword search, every claim cited to its record or
  doc with a link, "I don't know" when nothing supports it, and a held-out eval set scored on each change (accuracy,
  citations, refusals).
- **A financial copilot that proposes, never acts:** explain why a payment was held, draft a payment proposal, a
  policy change or a supplier check that goes into Purser's own workflow (the person approves with a passkey, four eyes
  above the threshold), forecast cash, flag anomalies, answer audit questions from the hash-chained log.
- **Security questions:** "what is off in my company and what does that leave open", Sentinel's findings explained,
  each Purser Security setting with the risk of switching it off, and a guided path to switch it on (still a passkey
  change).
- **Safety, tested:** prompt-injection defences tested by the weekly red team against Ask Purser too (invoice text,
  attachments, retrieved passages and tool output are data), output checked in code before it reaches the page (no
  links outside the allow-list, no account numbers in full), per-company and per-person quotas, a kill switch, and an
  OWASP LLM / agentic-AI assessment of it.
- **Wider reach:** Dutch and English (more languages), voice input, the same assistant in Purser OS (on device, reading
  the vault's status only) and through MCP for the customer's own Claude, read-only.
- **Model:** the current Claude model, its version pinned and recorded in each answer's provenance; the model change
  reviewed against the eval set before it goes live.

### Open issues

#578 (nightly browser check: Chromium makes ML-DSA passkeys, an Alta owner must be P-256), #590 (no log sink).
