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

### Open issues

#578 (nightly browser check: Chromium makes ML-DSA passkeys, an Alta owner must be P-256), #590 (no log sink).
