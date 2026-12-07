# Purser — Ultimate Security & Business Master Checklist

**Referentiedatum:** 6 december 2026  
**Scope:** Purser Cloud · Purser Security · Purser OS · Purser Hardware · Purser Sentinel · Purser Trust · GitHub · betaalrails · business operations

## Hoe dit document te gebruiken
**Omvang:** 887 individuele checklistpunten · 26 domeinen · 274 unieke projectlinks · 91 unieke officiële/referentielinks.

Dit is een brede, ongerangschikte catalogus van beveiligingsmaatregelen, verificatievereisten, open-sourceprojecten, standaarden en zakelijke randvoorwaarden. Geen prioriteitenlijst of planning. De checkboxen zijn niet vooraf aangevinkt: dit is geen nieuwe release-specifieke codeaudit. Een lege checkbox betekent **nog niet in dit document geverifieerd**, niet automatisch dat de maatregel ontbreekt. Sommige maatregelen zijn al aanwezig in Purser; andere zijn alternatieven, afhankelijk van platform en dreigingsmodel, of onderzoek. Kies per control de toepasselijke implementatie; installeer niet alle concurrerende tools tegelijk. Beoordeel onderhoud, licentie, compatibiliteit, extra aanvalsoppervlak en herkomst voordat je een project integreert. De links zijn referenties; niet elke repository of actuele release is afzonderlijk live gecontroleerd.

Bewijs per checkbox: `status | scope | code/config permalink | test/run ID | deployment/hardware evidence | independent reviewer | residual risk | owner`. Gebruik statussen `unknown`, `not applicable`, `design`, `implemented`, `tested`, `deployed`, `independently verified`. Een badge, modelcheck of self-assessment is niet automatisch productieassurance.

### Purser-bronnen

- Repository: https://github.com/agamemnon-coder/x402-business-agents
- Releases: https://github.com/agamemnon-coder/x402-business-agents/releases
- Website: https://kit11.max-31b.workers.dev/
- Security: https://kit11.max-31b.workers.dev/security
- Proof: https://kit11.max-31b.workers.dev/proof
- Eerder geïnspecteerde v1.6.0-release notes: https://github.com/agamemnon-coder/x402-business-agents/blob/v1.6.0/docs/releases/v1.6.0.md
- Eerder geïnspecteerde go-live checklist: https://github.com/agamemnon-coder/x402-business-agents/blob/v1.6.0/docs/go-live.md
- Eerder geïnspecteerde PQC-documentatie: https://github.com/agamemnon-coder/x402-business-agents/blob/v1.6.0/docs/security/post-quantum.md

De eerdere v1.6.0-inspectie vond onder meer hybride audit signatures, WebAuthn, herstelbestendige betaal-ID’s, mutation testing, SLSA-workflows en externe evidence-opslag. Dit bewijst niet automatisch de nieuwste implementatie, werkelijke hybride hardware-passkeys, productieconfiguratie of onafhankelijke assurance. Actualiseer die status aan de hand van de actuele release.

## Inhoud

- 01. Security architecture, threat modeling & governance (24 controls)
- 02. Classical cryptography & cryptographic engineering (27 controls)
- 03. Post-quantum cryptography, migration & hybrid protocols (37 controls)
- 04. Key management, PKI, HSM, secrets & custody (29 controls)
- 05. Hardware, firmware, physical security & trusted computing (38 controls)
- 06. Purser OS: boot, kernel, memory, filesystem & isolation (46 controls)
- 07. Purser OS: build, update, recovery & fleet security (25 controls)
- 08. Identity, passkeys, hybrid authorization & enterprise IAM (46 controls)
- 09. Network security, edge, DNS & transport (29 controls)
- 10. Cloud, infrastructure, containers & multi-tenancy (33 controls)
- 11. Application, frontend, browser & API security (52 controls)
- 12. AI-agent, MCP, model, RAG & autonomous-system security (49 controls)
- 13. Payment authorization, fraud, transaction integrity & financial rails (54 controls)
- 14. Audit integrity, independent verification, transparency & notaries (27 controls)
- 15. Data protection, privacy, databases, backup & recovery (34 controls)
- 16. GitHub governance, developer security & access management (33 controls)
- 17. Software supply chain, dependencies, packaging & releases (37 controls)
- 18. Secure development, testing, fuzzing & independent validation (37 controls)
- 19. Formal verification, protocol correctness & high-assurance engineering (20 controls)
- 20. Purser Sentinel: monitoring, SOC, detection, incident response & forensics (38 controls)
- 21. Email, communications, domain, support & social engineering security (19 controls)
- 22. Personnel, insider risk, physical office & organizational security (17 controls)
- 23. Advanced security research: confidential computing, privacy proofs & trust networks (19 controls)
- 24. Compliance, assurance, legal & regulatory scope (46 controls)
- 25. Business, commercial operations, customer readiness & partner integration (48 controls)
- 26. Acceptance evidence and business go/no-go conditions (no priority ranking) (23 controls)

---

## 01. Security architecture, threat modeling & governance

- [ ] **P01-001** — Volledige asset inventory: software, hardware, firmware, accounts, SaaS, secrets, API's, data en leveranciers
- [ ] **P01-002** — Data-flow diagrams en trust boundaries per Purser Cloud, Security, OS, Hardware, Sentinel en Trust
- [ ] **P01-003** — Threat modeling met STRIDE, LINDDUN, PASTA, attack trees en misuse cases
- [ ] **P01-004** — Security objectives en expliciete adversary capabilities per component
- [ ] **P01-005** — Defense-in-depth zonder afhankelijkheid van één beveiligingslaag
- [ ] **P01-006** — Zero Trust: authenticate, authorize, continuously evaluate
- [ ] **P01-007** — Least privilege, default deny en fail closed voor money-moving actions
- [ ] **P01-008** — Separation of duties en separation of privileges
- [ ] **P01-009** — Minimal trusted computing base en attack-surface reduction
- [ ] **P01-010** — Security invariants: nooit betalen zonder juiste policy, authority en exact terms
- [ ] **P01-011** — Trust-boundary mapping voor AI-agent, browser, backend, bank, OS, hardware en notaries
- [ ] **P01-012** — Compromise assumptions: browser, agent, cloud admin, GitHub admin, approver, supplier en rail
- [ ] **P01-013** — Blast-radius analysis per tenant, credential, service en betaalrail
- [ ] **P01-014** — Explicit trust assumptions, residual risks en security claim register
- [ ] **P01-015** — Security requirements traceability: control → code → test → release → runtime evidence
- [ ] **P01-016** — Abuse-case catalogue en security design review voor elke nieuwe feature
- [ ] **P01-017** — Architecture decision records (ADR) inclusief afgewezen alternatieven
- [ ] **P01-018** — Risk register, risk acceptance en compensating controls
- [ ] **P01-019** — Security ownership, incident authority en onafhankelijke reviewers
- [ ] **P01-020** — Security configuration baseline en change-control review
- [ ] **P01-021** — Central machine-readable control catalogue, evidence freshness en exceptions
- [ ] **P01-022** — Cross-component assurance case: claims, arguments, evidence en limitations
- [ ] **P01-023** — Threat intelligence en periodieke herziening van threat model
- [ ] **P01-024** — Safe defaults, secure onboarding en secure decommissioning

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| OWASP Threat Dragon | [OWASP Threat Dragon](https://github.com/OWASP/threat-dragon) | Threat modeling |
| Threagile | [Threagile](https://github.com/Threagile/threagile) | Threat models as code |
| MITRE CALDERA | [MITRE CALDERA](https://github.com/mitre/caldera) | Geautoriseerde labvalidatie |
| OSCAL | [OSCAL](https://github.com/usnistgov/OSCAL) | Machine-readable control catalogi |
| OpenSSF Gemara | [OpenSSF Gemara](https://github.com/ossf/gemara) | Evidence- en controlmodellering |

### Standaarden en officiële bronnen

- [NIST CSF](https://www.nist.gov/cyberframework)
- [NIST Zero Trust SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final)
- [MITRE ATT&CK](https://attack.mitre.org/)
- [LINDDUN](https://linddun.org/)

---

## 02. Classical cryptography & cryptographic engineering

- [ ] **P02-001** — Inventariseer alle algoritmen, modes, parameters, libraries, hardware, protocolversies en sleutelhouders
- [ ] **P02-002** — AES-256-GCM voor authenticated encryption waar passend
- [ ] **P02-003** — ChaCha20-Poly1305 / XChaCha20-Poly1305 waar platform en protocol dit toelaten
- [ ] **P02-004** — AES-GCM-SIV of andere misuse-resistant AEAD alleen met geschikte implementatie
- [ ] **P02-005** — AES-XTS voor disk encryption waar toepasselijk; geen authenticatieclaim voor XTS alleen
- [ ] **P02-006** — SHA-256, SHA-384, SHA-512 en SHA-3/SHAKE per toepassingsprofiel
- [ ] **P02-007** — BLAKE2/BLAKE3 alleen bij passende interoperabiliteit en security requirements
- [ ] **P02-008** — HMAC en HKDF voor message authentication en domain-separated derivation
- [ ] **P02-009** — Argon2id, scrypt of policy-goedgekeurde PBKDF2 voor eventuele wachtwoorden
- [ ] **P02-010** — Ed25519, ECDSA P-256/P-384, X25519/ECDH en legacy RSA uitsluitend waar nodig
- [ ] **P02-011** — RSA-PSS voor bestaande PKI-compatibiliteit; vermijd onnodige legacy crypto
- [ ] **P02-012** — Cryptographic nonce uniqueness, IV policy en counter rollover
- [ ] **P02-013** — Cryptographically secure RNG en entropy health checks
- [ ] **P02-014** — Canonical encoding: deterministic CBOR/COSE of expliciet gestandaardiseerde JSON canonicalization
- [ ] **P02-015** — Domain separation voor login, enrollment, payment approval, recovery en audit
- [ ] **P02-016** — Key identifiers, algorithm identifiers, versioning en protocol context binding
- [ ] **P02-017** — Authenticated encryption met associated data per tenant, record, field en purpose
- [ ] **P02-018** — Constant-time operations, secret-independent branches en timing review
- [ ] **P02-019** — Memory zeroization waar haalbaar; minimaliseer secret copies en garbage-collected key exposure
- [ ] **P02-020** — Cryptographic error handling zonder oracle of downgrade
- [ ] **P02-021** — Known-answer tests, malformed-input tests en cross-library interoperability
- [ ] **P02-022** — Strict signature validation: encoding, canonicality, key type, context en length
- [ ] **P02-023** — Strict certificate validation, trust store hygiene en key usage constraints
- [ ] **P02-024** — Rotation, expiry, revocation, compromise recovery en crypto migration
- [ ] **P02-025** — Forward secrecy en post-compromise security waar protocol dat ondersteunt
- [ ] **P02-026** — Key compromise blast-radius testing en crypto failure simulation
- [ ] **P02-027** — Geen eigen primitives of homegrown protocol zonder onafhankelijke review

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| OpenSSL | [OpenSSL](https://github.com/openssl/openssl) | TLS en cryptografische primitives |
| libsodium | [libsodium](https://github.com/jedisct1/libsodium) | High-level crypto |
| RustCrypto | [RustCrypto](https://github.com/RustCrypto) | Rust cryptografische crates |
| BoringSSL | [BoringSSL](https://github.com/google/boringssl) | TLS/crypto referentie, API niet stabiel |
| Mbed TLS | [Mbed TLS](https://github.com/Mbed-TLS/mbedtls) | Embedded crypto |
| Botan | [Botan](https://github.com/randombit/botan) | C++ crypto |
| Noble hashes | [Noble hashes](https://github.com/paulmillr/noble-hashes) | JS hashes |
| Noble curves | [Noble curves](https://github.com/paulmillr/noble-curves) | JS curves |
| Wycheproof | [Wycheproof](https://github.com/C2SP/wycheproof) | Adversarial crypto testvectors |

### Standaarden en officiële bronnen

- [NIST cryptographic standards](https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines)
- [RFC 8785 JSON Canonicalization](https://www.rfc-editor.org/rfc/rfc8785)
- [RFC 8949 CBOR](https://www.rfc-editor.org/rfc/rfc8949)
- [RFC 9052 COSE](https://www.rfc-editor.org/rfc/rfc9052)

---

## 03. Post-quantum cryptography, migration & hybrid protocols

- [ ] **P03-001** — Cryptography Bill of Materials (CBOM) automatisch genereren en per release vergelijken
- [ ] **P03-002** — Quantum exposure register: harvest-now-decrypt-later en future signature forgery
- [ ] **P03-003** — ML-KEM-512/768/1024 evalueren volgens security profile; standaardiseren op passende parameters
- [ ] **P03-004** — ML-DSA-44/65/87 evalueren voor signing use cases
- [ ] **P03-005** — SLH-DSA voor alternatieve hash-based signatures en langlevende offline trust anchors
- [ ] **P03-006** — LMS/HSS en XMSS/XMSS-MT uitsluitend wanneer state management aantoonbaar veilig is
- [ ] **P03-007** — FN-DSA/Falcon volgen als standaardisatie/implementatiematuriteit dit toelaat
- [ ] **P03-008** — HQC volgen als alternatieve code-based KEM; geen premature productieclaim
- [ ] **P03-009** — Hybride classical + PQ key establishment via gestandaardiseerde combiner/protocol
- [ ] **P03-010** — Hybride Ed25519/ML-DSA audit signatures met beide signatures verplicht
- [ ] **P03-011** — Hybride ECDSA/WebAuthn + ML-DSA financial approval protocol
- [ ] **P03-012** — Onafhankelijke sleutelgeneratie en custody per leg waar trust independence nodig is
- [ ] **P03-013** — Review van shared-seed derivation, common-mode failures en key-compromise assumptions
- [ ] **P03-014** — Bind beide signatures aan dezelfde canonical payload, tenant, device, session, purpose en protocolversie
- [ ] **P03-015** — Bind algorithm suite en negotiation transcript tegen downgrade en algorithm confusion
- [ ] **P03-016** — Reject missing, invalid, revoked of unexpected classical/PQ leg
- [ ] **P03-017** — Migrate historical classical-only evidence expliciet; label assurance en prevent silent downgrade
- [ ] **P03-018** — PQC key enrollment, rotation, revocation en recovery zonder klassieke bypass
- [ ] **P03-019** — PQC TLS op edge én interne hops; meet werkelijk onderhandelde cipher/key-exchange suites
- [ ] **P03-020** — PQC mTLS voor machine identity waar ecosystem ondersteuning biedt
- [ ] **P03-021** — PQC SSH, VPN en messaging evalueren per volwassen protocol
- [ ] **P03-022** — PQC certificaatketens en trust anchors; interoperabiliteit testen
- [ ] **P03-023** — PQC firmware signing en boot/update verification waar verifier ondersteuning biedt
- [ ] **P03-024** — PQC software artifacts, release manifests, backups en archive signatures
- [ ] **P03-025** — PQC hardware key storage: onderscheid sealed-at-rest, software execution en echte hardware signing
- [ ] **P03-026** — PQC side-channel/fault-injection resistance en constant-time library review
- [ ] **P03-027** — NIST KAT/ACVP vectoren voor elk gekozen algoritme en parameterprofiel
- [ ] **P03-028** — Cross-implementation sign/verify en encapsulate/decapsulate compatibility
- [ ] **P03-029** — Negative testing voor truncated/oversized signatures, ciphertext, keys en malformed encodings
- [ ] **P03-030** — Performance benchmarks op eigen hardware: latency, RAM, CPU, bandwidth, battery en thermals
- [ ] **P03-031** — DoS resistance voor grote PQ signatures/certificates, request limits en bounded verification costs
- [ ] **P03-032** — Crypto-agility API, policy-driven suite selection en gecontroleerde migratie/rollback
- [ ] **P03-033** — Quantum risk lifecycle voor data met lange confidentiality- of authenticity-retention
- [ ] **P03-034** — Formal verification van hybrid combiner, enrollment, transaction binding en anti-downgrade
- [ ] **P03-035** — Independent cryptographic audit en reproduceerbare protocol test suite
- [ ] **P03-036** — Publiceer expliciet welke onderdelen niet PQ-resistant zijn: passkeys, bank protocols, legacy certificates, etc.
- [ ] **P03-037** — Geen marketingterm quantum-proof; documenteer concrete security assumptions

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Open Quantum Safe liboqs | [Open Quantum Safe liboqs](https://github.com/open-quantum-safe/liboqs) | PQC research/integration; review production suitability |
| OQS Provider | [OQS Provider](https://github.com/open-quantum-safe/oqs-provider) | OpenSSL PQC experimentation |
| PQClean | [PQClean](https://github.com/PQClean/PQClean) | Referentie-implementaties en testvergelijking |
| Noble post-quantum | [Noble post-quantum](https://github.com/paulmillr/noble-post-quantum) | JS PQ primitives |
| CIRCL | [CIRCL](https://github.com/cloudflare/circl) | Go cryptografische implementaties |
| RustCrypto KEMs | [RustCrypto KEMs](https://github.com/RustCrypto/KEMs) | Rust KEM implementations |
| RustCrypto signatures | [RustCrypto signatures](https://github.com/RustCrypto/signatures) | Rust signature algorithms |
| pqm4 | [pqm4](https://github.com/mupq/pqm4) | Embedded benchmarking research |
| ACVP | [ACVP](https://github.com/usnistgov/ACVP) | Algorithm validation protocol |
| Rosenpass | [Rosenpass](https://github.com/rosenpass/rosenpass) | PQ key exchange voor VPN-evaluatie |
| OpenSSH portable | [OpenSSH portable](https://github.com/openssh/openssh-portable) | SSH hybrid KEX mogelijkheden |

### Standaarden en officiële bronnen

- [NIST PQC](https://csrc.nist.gov/projects/post-quantum-cryptography)
- [FIPS 203 ML-KEM](https://csrc.nist.gov/pubs/fips/203/final)
- [FIPS 204 ML-DSA](https://csrc.nist.gov/pubs/fips/204/final)
- [FIPS 205 SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final)
- [NIST SP 800-208 stateful hash-based signatures](https://csrc.nist.gov/pubs/sp/800/208/final)
- [NIST SP 800-227 KEM recommendations](https://csrc.nist.gov/pubs/sp/800/227/final)
- [NIST IR 8547 transition](https://csrc.nist.gov/pubs/ir/8547/final)
- [UK NCSC PQ migration](https://www.ncsc.gov.uk/paper/next-steps-in-preparing-for-post-quantum-cryptography)
- [IETF PQUIP](https://datatracker.ietf.org/wg/pquip/about/)

---

## 04. Key management, PKI, HSM, secrets & custody

- [ ] **P04-001** — Full key lifecycle: generation, registration, activation, usage, rotation, suspension, revocation, destruction
- [ ] **P04-002** — Classify data encryption, signing, transport, recovery, release en root keys per security boundary
- [ ] **P04-003** — Per-tenant data encryption keys en envelope encryption met KEK/DEK separation
- [ ] **P04-004** — HSM/TPM/secure element-backed keys voor geschikte algorithms
- [ ] **P04-005** — Non-exportability en proof of hardware execution; controleer werkelijke eigenschappen
- [ ] **P04-006** — External KMS/HSM met workload identity en least privilege
- [ ] **P04-007** — PKCS#11 interoperability, KMIP waar functioneel vereist
- [ ] **P04-008** — Key derivation met purpose-specific labels en tenant isolation
- [ ] **P04-009** — Offline root CA, intermediate CAs en certificate lifecycle management
- [ ] **P04-010** — Short-lived workload certificates, automated renewal en revocation
- [ ] **P04-011** — Certificate Transparency monitoring voor publieke TLS certs
- [ ] **P04-012** — Internal PKI trust anchor distribution en root rollover
- [ ] **P04-013** — Key ceremony, dual control, split knowledge en documented custody
- [ ] **P04-014** — Threshold signing/MPC alleen met reviewed schemes en expliciete trust assumptions
- [ ] **P04-015** — Shamir secret sharing voor offline recovery waar passend; geen verwarring met threshold signing
- [ ] **P04-016** — Recovery keys offline, geographically separated en regularly tested
- [ ] **P04-017** — Secret vault, dynamic credentials en short-lived access tokens
- [ ] **P04-018** — Secret scanning in repo, CI, artifacts, logs, images, mobile apps en backups
- [ ] **P04-019** — No hardcoded secrets of credentials in frontend/client SDKs
- [ ] **P04-020** — Environment-specific secrets en development/production isolation
- [ ] **P04-021** — Rotation on compromise, automated expiry en inventory reconciliation
- [ ] **P04-022** — Service account credential rotation zonder downtime
- [ ] **P04-023** — Hardware RNG/OS CSPRNG validation, approved entropy sources
- [ ] **P04-024** — Key access logs, alerts en independent audit trail
- [ ] **P04-025** — Key backup, restore en cryptographic erasure verification
- [ ] **P04-026** — Break-glass access met dual approval, time limits en post-event review
- [ ] **P04-027** — Secret redaction in errors, logs, telemetry en crash dumps
- [ ] **P04-028** — KMS/HSM failure behavior: fail closed, no silent fallback to software keys
- [ ] **P04-029** — Evaluate FIPS 140-3 validated modules where customer/regulation requires; distinguish algorithm conformance from module validation

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| OpenBao | [OpenBao](https://github.com/openbao/openbao) | Secrets management |
| Infisical | [Infisical](https://github.com/Infisical/infisical) | Secret management; edition/licence check |
| SOPS | [SOPS](https://github.com/getsops/sops) | Encrypted config |
| age | [age](https://github.com/FiloSottile/age) | File encryption |
| step-ca | [step-ca](https://github.com/smallstep/certificates) | Internal PKI |
| EJBCA Community | [EJBCA Community](https://github.com/Keyfactor/ejbca-ce) | PKI |
| SoftHSM | [SoftHSM](https://github.com/opendnssec/SoftHSMv2) | PKCS#11 simulation, NOT hardware assurance |
| OpenSC | [OpenSC](https://github.com/OpenSC/OpenSC) | Smartcard interfaces |
| TPM2 PKCS11 | [TPM2 PKCS11](https://github.com/tpm2-software/tpm2-pkcs11) | TPM-backed keys |
| cert-manager | [cert-manager](https://github.com/cert-manager/cert-manager) | Kubernetes certificate lifecycle |
| External Secrets Operator | [External Secrets Operator](https://github.com/external-secrets/external-secrets) | Secret synchronization |

### Standaarden en officiële bronnen

- [NIST SP 800-57](https://csrc.nist.gov/projects/key-management)
- [FIPS 140-3 CMVP](https://csrc.nist.gov/projects/cryptographic-module-validation-program)

---

## 05. Hardware, firmware, physical security & trusted computing

- [ ] **P05-001** — Hardware bill of materials, vendor support lifecycle en provenance
- [ ] **P05-002** — Asset serials, physical custody, tamper-evident inventory en device enrollment
- [ ] **P05-003** — Hardware root of trust: TPM 2.0, secure element of supported platform root
- [ ] **P05-004** — Discrete versus firmware TPM trust assumptions en hardware limitations
- [ ] **P05-005** — TPM endorsement key, attestation key en device identity enrollment
- [ ] **P05-006** — TPM PCR policy, sealing/unsealing en policy-authorized firmware upgrades
- [ ] **P05-007** — TPM dictionary attack lockout en safe recovery
- [ ] **P05-008** — UEFI Secure Boot met gecontroleerde PK/KEK/db/dbx en revocation lifecycle
- [ ] **P05-009** — Measured Boot met event-log verification, nonce-bound TPM quotes en independent verifier
- [ ] **P05-010** — Boot Guard / AMD platform equivalents: inspecteer daadwerkelijke platformondersteuning
- [ ] **P05-011** — Firmware authenticity, signed updates, anti-rollback en protected SPI flash
- [ ] **P05-012** — UEFI configuration lockdown en firmware admin credentials
- [ ] **P05-013** — Disable unnecessary boot paths, devices en remote management services
- [ ] **P05-014** — Firmware and option ROM inventory; microcode security updates
- [ ] **P05-015** — BMC/management controller isolation indien aanwezig
- [ ] **P05-016** — IOMMU, DMA protection, external PCIe/Thunderbolt security
- [ ] **P05-017** — USB/HID allowlisting en malicious peripheral threat model
- [ ] **P05-018** — Physical chassis lock/tamper seals en theft response
- [ ] **P05-019** — Secure provisioning ceremony, ownership transfer en decommissioning
- [ ] **P05-020** — Encrypted storage met TPM + PIN waar passend
- [ ] **P05-021** — Cold-boot, suspend/hibernate, RAM exposure en power-state security review
- [ ] **P05-022** — Disable unnecessary debug ports, JTAG/SWD/UART access in production hardware
- [ ] **P05-023** — Trusted independent display voor bedrag, valuta, ontvanger en transaction hash
- [ ] **P05-024** — Physical confirmation input bound to display/signing operation
- [ ] **P05-025** — Secure element or HSM evaluation voor classical and PQ key execution
- [ ] **P05-026** — Side-channel assessment: timing, cache, power, EM, thermal en shared resources
- [ ] **P05-027** — Fault-injection resistance testing door gespecialiseerd lab
- [ ] **P05-028** — Hardware supply chain en counterfeit/component authenticity review
- [ ] **P05-029** — Fault detection, watchdogs, brownout handling en fail-safe behavior
- [ ] **P05-030** — CPU speculative execution mitigation, microarchitectural risk assessment
- [ ] **P05-031** — Intel CET / ARM PAC / BTI / MTE waar ondersteund
- [ ] **P05-032** — TEE evaluation: SGX, TDX, SEV-SNP, TrustZone, CCA; beperkingen expliciet maken
- [ ] **P05-033** — Remote attestation freshness, reference measurements, device revocation en verifier independence
- [ ] **P05-034** — Firmware recovery image en authenticated emergency update procedure
- [ ] **P05-035** — Physical environmental resilience: power loss, storage failure, UPS, temperature en transport
- [ ] **P05-036** — Hardware prototype test records, independent lab report en manufacturing QA
- [ ] **P05-037** — Hardware certification scope: FIDO, Common Criteria, FIPS module validation where relevant
- [ ] **P05-038** — Device recycling, secure destruction en cryptographic erasure

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| TPM2 tools | [TPM2 tools](https://github.com/tpm2-software/tpm2-tools) | TPM tooling |
| TPM2 TSS | [TPM2 TSS](https://github.com/tpm2-software/tpm2-tss) | TPM software stack |
| swtpm | [swtpm](https://github.com/stefanberger/swtpm) | Simulation only |
| Keylime | [Keylime](https://github.com/keylime/keylime) | Remote attestation |
| CHIPSEC | [CHIPSEC](https://github.com/chipsec/chipsec) | Authorized platform security assessment |
| fwupd | [fwupd](https://github.com/fwupd/fwupd) | Firmware updates |
| coreboot | [coreboot](https://github.com/coreboot/coreboot) | Firmware alternative on supported hardware |
| EDK II | [EDK II](https://github.com/tianocore/edk2) | UEFI development |
| heads | [heads](https://github.com/linuxboot/heads) | Measured boot-oriented firmware |
| TrenchBoot | [TrenchBoot](https://github.com/TrenchBoot) | Dynamic root of trust research |
| OpenTitan | [OpenTitan](https://github.com/lowRISC/opentitan) | Open hardware root-of-trust research |
| MCUboot | [MCUboot](https://github.com/mcu-tools/mcuboot) | Embedded secure boot |
| Trusted Firmware-M | [Trusted Firmware-M](https://github.com/TrustedFirmware-M/trusted-firmware-m) | Embedded trust services |
| OP-TEE | [OP-TEE](https://github.com/OP-TEE/optee_os) | TEE OS |
| Veraison | [Veraison](https://github.com/veraison) | Attestation services |
| USBGuard | [USBGuard](https://github.com/USBGuard/usbguard) | USB policy |
| SoloKeys | [SoloKeys](https://github.com/solokeys/solo) | Authenticator research/reference |

### Standaarden en officiële bronnen

- [TCG TPM](https://trustedcomputinggroup.org/resource/tpm-library-specification/)
- [NIST SP 800-193 firmware resiliency](https://csrc.nist.gov/pubs/sp/800/193/final)
- [IETF RATS architecture](https://www.rfc-editor.org/rfc/rfc9334)
- [UEFI specifications](https://uefi.org/specifications)

---

## 06. Purser OS: boot, kernel, memory, filesystem & isolation

- [ ] **P06-001** — Choose maintained minimal base OS with security update SLA; avoid unnecessary custom kernel
- [ ] **P06-002** — Immutable/read-only root filesystem en signed system images
- [ ] **P06-003** — Signed Unified Kernel Images (UKI) en measured initrd/kernel command line
- [ ] **P06-004** — Owner-controlled secure boot policy with revocation and recovery
- [ ] **P06-005** — Kernel lockdown, signed modules en disable unnecessary modules
- [ ] **P06-006** — dm-verity root integrity en fs-verity for individual immutable files
- [ ] **P06-007** — LUKS2 full-disk encryption; TPM-bound unlock with user factor where appropriate
- [ ] **P06-008** — Encrypted swap or no swap; controlled hibernate/suspend policy
- [ ] **P06-009** — IMA measurement/appraisal en EVM metadata protection where appropriate
- [ ] **P06-010** — Kernel ASLR/KASLR, NX/DEP, stack protector, hardened allocator en guard pages
- [ ] **P06-011** — Compiler CFI, shadow stack, PIE, RELRO, FORTIFY_SOURCE en stack clash protection
- [ ] **P06-012** — Restrict ptrace, unprivileged user namespaces, perf events, BPF en core dumps as appropriate
- [ ] **P06-013** — Kernel hardening config review, sysctl baseline en reproducible config
- [ ] **P06-014** — Disable unnecessary kernel interfaces, filesystems, drivers, protocols en debug features
- [ ] **P06-015** — Linux capability minimization, no_new_privs en seccomp allowlists
- [ ] **P06-016** — SELinux enforcing or AppArmor profile enforcement; avoid conflicting redundant policies
- [ ] **P06-017** — Landlock, namespaces, cgroups v2 en mount isolation where appropriate
- [ ] **P06-018** — systemd service hardening: DynamicUser, ProtectSystem, PrivateDevices, restrictions
- [ ] **P06-019** — Separate signing service from browser, agent, user session and network-facing processes
- [ ] **P06-020** — MicroVM isolation using Firecracker, Kata or alternative; assess TCB and boundary
- [ ] **P06-021** — Hypervisor hardening, device passthrough restriction en VM image provenance
- [ ] **P06-022** — Sandbox untrusted invoice/PDF/browser workloads with resource caps
- [ ] **P06-023** — Ephemeral disposable workloads, network isolation en no shared clipboard by default
- [ ] **P06-024** — App allowlisting and executable provenance enforcement
- [ ] **P06-025** — Dedicated trusted approval UI and secure attention/confirmation mechanism
- [ ] **P06-026** — Separate admin and approver profiles; locked-down kiosk mode where appropriate
- [ ] **P06-027** — OS package inventory, minimal package set and verified signed repositories
- [ ] **P06-028** — No unnecessary daemons, exposed ports, remote shell or desktop services
- [ ] **P06-029** — Secure SSH admin access where needed; hardware-backed credentials and short-lived certificates
- [ ] **P06-030** — Runtime integrity monitoring and security event collection
- [ ] **P06-031** — Endpoint protection, file integrity checks and baseline drift alerts
- [ ] **P06-032** — Auditd and centralized logs with privacy-safe redaction
- [ ] **P06-033** — Network firewall default-deny nftables, per-service egress restrictions
- [ ] **P06-034** — DNS policy and time synchronization integrity
- [ ] **P06-035** — Root account restrictions and emergency recovery procedures
- [ ] **P06-036** — User provisioning, session timeout, screen lock and local authentication
- [ ] **P06-037** — Peripheral allowlisting and removable-media handling
- [ ] **P06-038** — Secure wipe of temporary files and secrets; realistic SSD limitations
- [ ] **P06-039** — Memory-safe languages for new privileged components where feasible
- [ ] **P06-040** — Resource limits for CPU, memory, disk, descriptors and processes
- [ ] **P06-041** — Kernel CVE tracking, supported version lifecycle and emergency patch testing
- [ ] **P06-042** — Host vulnerability scanning with documented safe policy
- [ ] **P06-043** — CIS Linux baseline mapping, exceptions and reproducible compliance tests
- [ ] **P06-044** — OS SBOM, CBOM, image digest, build provenance and signed configuration
- [ ] **P06-045** — Hardware-in-the-loop tests of boot, tamper detection, update, rollback and power failure
- [ ] **P06-046** — Accessible approval UI, multilingual canonical display, decimal and Unicode ambiguity testing

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Linux kernel | [Linux kernel](https://github.com/torvalds/linux) | Kernel reference |
| systemd | [systemd](https://github.com/systemd/systemd) | UKI, boot, service hardening |
| cryptsetup | [cryptsetup](https://gitlab.com/cryptsetup/cryptsetup) | LUKS2 and dm-verity tooling |
| SELinux | [SELinux](https://github.com/SELinuxProject/selinux) | Mandatory access control |
| AppArmor | [AppArmor](https://gitlab.com/apparmor/apparmor) | Mandatory access control alternative |
| libseccomp | [libseccomp](https://github.com/seccomp/libseccomp) | Syscall filtering |
| Firecracker | [Firecracker](https://github.com/firecracker-microvm/firecracker) | MicroVMs |
| Kata Containers | [Kata Containers](https://github.com/kata-containers/kata-containers) | VM isolation |
| gVisor | [gVisor](https://github.com/google/gvisor) | Application kernel sandbox |
| bubblewrap | [bubblewrap](https://github.com/containers/bubblewrap) | Process sandbox |
| Qubes OS | [Qubes OS](https://github.com/QubesOS) | Compartmentalization reference |
| GrapheneOS | [GrapheneOS](https://github.com/GrapheneOS) | Hardened Android design reference |
| seL4 | [seL4](https://github.com/seL4/seL4) | Formally verified microkernel research |
| Nixpkgs | [Nixpkgs](https://github.com/NixOS/nixpkgs) | Declarative OS/packages |
| Fedora CoreOS | [Fedora CoreOS](https://github.com/coreos/fedora-coreos-config) | Immutable OS reference |
| Lynis | [Lynis](https://github.com/CISOfy/lynis) | Host audit |
| OpenSCAP | [OpenSCAP](https://github.com/OpenSCAP/openscap) | Security baseline assessment |
| ComplianceAsCode | [ComplianceAsCode](https://github.com/ComplianceAsCode/content) | Compliance content |
| audit-userspace | [audit-userspace](https://github.com/linux-audit/audit-userspace) | Linux audit tooling |

### Standaarden en officiële bronnen

- [Linux kernel security](https://docs.kernel.org/security/)
- [Systemd sandboxing](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)
- [CIS Benchmarks](https://www.cisecurity.org/cis-benchmarks)

---

## 07. Purser OS: build, update, recovery & fleet security

- [ ] **P07-001** — Declarative reproducible appliance image build with pinned sources
- [ ] **P07-002** — Hermetic or isolated build environment and independently rebuilt images
- [ ] **P07-003** — Signed OS images, signed manifests and boot chain verification
- [ ] **P07-004** — Separate signing keys for OS update, recovery, firmware and applications
- [ ] **P07-005** — Offline update root, delegated signing roles, threshold control and key rotation
- [ ] **P07-006** — TUF-style protection against rollback, freeze, mix-and-match and compromised mirrors
- [ ] **P07-007** — A/B atomic partitions with boot health checks and controlled rollback
- [ ] **P07-008** — Security-version monotonicity and anti-rollback state outside mutable disk
- [ ] **P07-009** — Explicit recovery exception protocol with audit trail; never silently bypass trust checks
- [ ] **P07-010** — Authenticated delta updates and full-image fallback
- [ ] **P07-011** — Power-loss and interrupted-update tests
- [ ] **P07-012** — Update integrity and version pinning before device activation
- [ ] **P07-013** — Canary/staged rollout, fleet status and signed update receipts
- [ ] **P07-014** — Hardware compatibility matrix and supported versions
- [ ] **P07-015** — Automatic security patches with safe maintenance window and health gates
- [ ] **P07-016** — Recovery image integrity, offline reinstall and known-good device state
- [ ] **P07-017** — Attestation after every update, configuration change and recovery
- [ ] **P07-018** — Device enrollment/provisioning, configuration management and revocation
- [ ] **P07-019** — Central fleet inventory, patch compliance and update end-of-life notifications
- [ ] **P07-020** — Lost/stolen device lockdown and re-enrollment with dual authorization
- [ ] **P07-021** — Golden image, image digest and device-specific keys generated after imaging
- [ ] **P07-022** — No pre-baked credentials or cloned hardware identities
- [ ] **P07-023** — Rollback of application data without rollback of payment idempotency/revocation state
- [ ] **P07-024** — Recovery drills, RTO/RPO measurement and restore acceptance evidence
- [ ] **P07-025** — Device disposal, secure erase and certificate revocation

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| TUF | [TUF](https://github.com/theupdateframework/python-tuf) | Secure update metadata |
| Uptane | [Uptane](https://github.com/uptane) | Advanced update threat model |
| RAUC | [RAUC](https://github.com/rauc/rauc) | A/B embedded updates |
| SWUpdate | [SWUpdate](https://github.com/sbabic/swupdate) | Embedded Linux updates |
| OSTree | [OSTree](https://github.com/ostreedev/ostree) | Atomic filesystem deployment |
| bootc | [bootc](https://github.com/containers/bootc) | Bootable container images |
| Buildroot | [Buildroot](https://github.com/buildroot/buildroot) | Embedded Linux builds |
| Yocto/OpenEmbedded | [Yocto/OpenEmbedded](https://github.com/openembedded/openembedded-core) | Custom Linux build ecosystem |
| mkosi | [mkosi](https://github.com/systemd/mkosi) | OS image build |
| Ansible | [Ansible](https://github.com/ansible/ansible) | Configuration management |

### Standaarden en officiële bronnen

- [The Update Framework](https://theupdateframework.io/)
- [Uptane standard](https://uptane.org/)

---

## 08. Identity, passkeys, hybrid authorization & enterprise IAM

- [ ] **P08-001** — WebAuthn/FIDO2 passwordless authentication and phishing-resistant MFA
- [ ] **P08-002** — Platform versus roaming authenticators; device-bound versus synced passkeys
- [ ] **P08-003** — RP ID, origin, challenge, clientDataJSON and authenticatorData validation
- [ ] **P08-004** — Enforce user verification and user presence as required by policy
- [ ] **P08-005** — Credential algorithm allowlisting and strict public-key validation
- [ ] **P08-006** — Authenticator attestation and AAGUID policy with documented limitations
- [ ] **P08-007** — FIDO Metadata Service verification and authenticator status lifecycle
- [ ] **P08-008** — Nonce-bound registration and login; replay and challenge expiry controls
- [ ] **P08-009** — Credential counters: handle synced credentials correctly; do not rely solely on counters
- [ ] **P08-010** — Credential discovery and account enumeration protection
- [ ] **P08-011** — Secure device enrollment with existing strong identity proof
- [ ] **P08-012** — Enrollment of new approvers with separation of duties and second-person review
- [ ] **P08-013** — Exact payment terms binding, canonical serialization and unique approval identifiers
- [ ] **P08-014** — Bind payment purpose, tenant, payee ID, bank details, amount, currency, expiry, policy version, rail and nonce
- [ ] **P08-015** — Sign full financial context including fee/FX/attempt where needed; avoid ambiguous representation
- [ ] **P08-016** — Trusted display of the exact signed transaction independent of untrusted webpage where feasible
- [ ] **P08-017** — Dual-signature classical WebAuthn plus PQ co-signature bound to same transaction and session
- [ ] **P08-018** — Clearly distinguish standards-compatible passkey from proprietary hybrid transaction authorization
- [ ] **P08-019** — Hybrid enrollment must bind both public keys and identities to same credential record
- [ ] **P08-020** — Reject partial hybrid enrollment, classical-only fallback, credential substitution and downgrade
- [ ] **P08-021** — Hybrid credential recovery, revocation and migration with equal or stronger assurance
- [ ] **P08-022** — Hardware-backed PQ key custody verification and honest attestation labels
- [ ] **P08-023** — Approve, reject, cancel, expiry, revocation and execution state machine
- [ ] **P08-024** — Four-eyes approval with distinct human identities and nonshared authenticators
- [ ] **P08-025** — Transaction-specific step-up authentication and risk-based policy
- [ ] **P08-026** — Independent out-of-band confirmation and server-generated signed terms
- [ ] **P08-027** — Cooldown and cancellation windows; avoid presenting notification alone as prevention
- [ ] **P08-028** — Lost-device recovery, out-of-band identity proof and independent review
- [ ] **P08-029** — Recovery tokens single-use, short-lived, scope-bound and audited
- [ ] **P08-030** — Revoke old sessions, credentials, invites, derived API keys and delegations after recovery
- [ ] **P08-031** — No weaker email/SMS-only fallback for high-risk payment authorization
- [ ] **P08-032** — Session fixation prevention, rotation after login/elevation and idle/absolute timeouts
- [ ] **P08-033** — Device and session inventory, logout-all and anomaly-based revocation
- [ ] **P08-034** — Secure cookies: HttpOnly, Secure, SameSite where appropriate
- [ ] **P08-035** — Adaptive access, impossible-travel signals and device risk without discriminatory inference
- [ ] **P08-036** — Enterprise OIDC/SAML SSO, tenant-specific federation and signature validation
- [ ] **P08-037** — SCIM lifecycle provisioning, immediate offboarding and group-role mapping
- [ ] **P08-038** — RBAC, ABAC, ReBAC and policy consistency across API/UI/worker
- [ ] **P08-039** — Privileged access management, just-in-time and just-enough admin permissions
- [ ] **P08-040** — Break-glass access, dual control and independently audited emergency actions
- [ ] **P08-041** — Service and workload identity, non-human identity inventory and short-lived credentials
- [ ] **P08-042** — Machine-to-machine OAuth scopes, audience binding, DPoP/mTLS where applicable
- [ ] **P08-043** — OAuth authorization code + PKCE, state, nonce and redirect allowlist
- [ ] **P08-044** — Refresh token rotation and reuse detection; consent and scope visibility
- [ ] **P08-045** — Passkey browser/device matrix, virtual-authenticator tests AND real hardware tests
- [ ] **P08-046** — Independent protocol review, interoperability evidence and authenticator certification where applicable

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| SimpleWebAuthn | [SimpleWebAuthn](https://github.com/MasterKale/SimpleWebAuthn) | WebAuthn JS |
| Yubico python-fido2 | [Yubico python-fido2](https://github.com/Yubico/python-fido2) | FIDO2 client/testing |
| libfido2 | [libfido2](https://github.com/Yubico/libfido2) | Authenticator integration |
| WebAuthn Rust | [WebAuthn Rust](https://github.com/kanidm/webauthn-rs) | WebAuthn server |
| OpenSK | [OpenSK](https://github.com/google/OpenSK) | Experimental authenticator reference |
| Keycloak | [Keycloak](https://github.com/keycloak/keycloak) | IAM/SSO |
| Kanidm | [Kanidm](https://github.com/kanidm/kanidm) | Identity management |
| Authentik | [Authentik](https://github.com/goauthentik/authentik) | Identity provider |
| Dex | [Dex](https://github.com/dexidp/dex) | OIDC federation |
| Ory Hydra | [Ory Hydra](https://github.com/ory/hydra) | OAuth2/OIDC |
| OpenFGA | [OpenFGA](https://github.com/openfga/openfga) | Relationship authorization |
| SpiceDB | [SpiceDB](https://github.com/authzed/spicedb) | Authorization alternative |
| Cedar | [Cedar](https://github.com/cedar-policy/cedar) | Policy evaluation |
| OPA | [OPA](https://github.com/open-policy-agent/opa) | Policy as code |

### Standaarden en officiële bronnen

- [W3C WebAuthn](https://www.w3.org/TR/webauthn-3/)
- [FIDO specifications](https://fidoalliance.org/specifications-overview/)
- [FIDO Metadata Service](https://fidoalliance.org/metadata/)
- [NIST digital identity](https://pages.nist.gov/800-63-4/)
- [OAuth security BCP RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)
- [DPoP RFC 9449](https://www.rfc-editor.org/rfc/rfc9449)

---

## 09. Network security, edge, DNS & transport

- [ ] **P09-001** — Document network topology and ingress/egress trust boundaries
- [ ] **P09-002** — TLS 1.3, legacy TLS policy, cipher suite review and certificate validation
- [ ] **P09-003** — Hybrid PQ TLS negotiation measurement for supported endpoints and clients
- [ ] **P09-004** — Mutual TLS service authentication and certificate lifecycle
- [ ] **P09-005** — Zero Trust Network Access; no ambient network trust
- [ ] **P09-006** — Network microsegmentation: management, signing, data, agent and public tiers
- [ ] **P09-007** — Default deny ingress and egress; application-aware network policies
- [ ] **P09-008** — Firewall policy review, port inventory and shadow rule detection
- [ ] **P09-009** — WAF managed/custom rules with false-positive testing
- [ ] **P09-010** — DDoS protection, request budgets, connection limits and upstream resource caps
- [ ] **P09-011** — Layer 7 rate limits, per-tenant quotas, sliding windows and abuse controls
- [ ] **P09-012** — API gateway authentication and schema/size limits
- [ ] **P09-013** — Origin lockdown and protection against bypassing edge/WAF
- [ ] **P09-014** — Proxy header trust and correct client IP attribution
- [ ] **P09-015** — DNSSEC for supported domains and registrar security
- [ ] **P09-016** — CAA records, certificate monitoring and domain takeover prevention
- [ ] **P09-017** — Secure recursive resolver, DNS filtering and controlled egress
- [ ] **P09-018** — DNS rebinding and SSRF controls for URL-fetching services
- [ ] **P09-019** — Internal DNS isolation and service discovery authentication
- [ ] **P09-020** — VPN/remote access via vetted protocol, device identity and least privilege
- [ ] **P09-021** — Network IDS/IPS, anomaly detection and flow metadata
- [ ] **P09-022** — NTP/time sync trust, clock drift detection and transaction deadline behavior
- [ ] **P09-023** — Network packet capture only in authorized environments with data minimization
- [ ] **P09-024** — TLS key logging disabled in production; protect session tickets and ticket rotation
- [ ] **P09-025** — WebSocket security, SSE bounds and long-lived session revocation
- [ ] **P09-026** — HTTP/2/HTTP/3 resource exhaustion defense and reverse-proxy patching
- [ ] **P09-027** — Secure email transport with MTA-STS/TLS-RPT where applicable
- [ ] **P09-028** — SMTP outbound restrictions and prevent use as open relay
- [ ] **P09-029** — Network outage, partition, latency and replay resilience drills

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| WireGuard | [WireGuard](https://github.com/WireGuard) | VPN ecosystem |
| Headscale | [Headscale](https://github.com/juanfont/headscale) | Control server for compatible clients |
| OpenZiti | [OpenZiti](https://github.com/openziti/ziti) | Zero-trust networking |
| Envoy | [Envoy](https://github.com/envoyproxy/envoy) | Service proxy |
| Caddy | [Caddy](https://github.com/caddyserver/caddy) | TLS web server |
| HAProxy | [HAProxy](https://github.com/haproxy/haproxy) | Proxy/load balancer |
| Coraza | [Coraza](https://github.com/corazawaf/coraza) | WAF |
| OWASP CRS | [OWASP CRS](https://github.com/coreruleset/coreruleset) | WAF rules |
| Suricata | [Suricata](https://github.com/OISF/suricata) | IDS/IPS |
| Zeek | [Zeek](https://github.com/zeek/zeek) | Network monitoring |
| Unbound | [Unbound](https://github.com/NLnetLabs/unbound) | DNS resolver |
| CoreDNS | [CoreDNS](https://github.com/coredns/coredns) | DNS service |
| step-ca | [step-ca](https://github.com/smallstep/certificates) | Internal PKI |
| SPIRE | [SPIRE](https://github.com/spiffe/spire) | Workload identity |

### Standaarden en officiële bronnen

- [TLS 1.3 RFC 8446](https://www.rfc-editor.org/rfc/rfc8446)
- [SPIFFE](https://spiffe.io/)
- [Cloudflare documentation](https://developers.cloudflare.com/)

---

## 10. Cloud, infrastructure, containers & multi-tenancy

- [ ] **P10-001** — Cloud account root protection with separate hardware-backed admin identities
- [ ] **P10-002** — Separate production, staging, development and sandbox accounts/projects/secrets
- [ ] **P10-003** — Cloud IAM permission inventory, least privilege and periodic access recertification
- [ ] **P10-004** — Infrastructure as Code with reviewed changes and policy gates
- [ ] **P10-005** — Cloud configuration drift and security posture monitoring
- [ ] **P10-006** — Workload identity federation, OIDC and short-lived credentials
- [ ] **P10-007** — No shared privileged long-lived platform tokens in tenant runners
- [ ] **P10-008** — Dedicated payment execution service and restricted rail credentials
- [ ] **P10-009** — Tenant isolation in database queries, object storage, cache, queue, logs and jobs
- [ ] **P10-010** — Test cross-tenant isolation across every route, role, export, backup and recovery path
- [ ] **P10-011** — Database role separation, row-level policy where supported, safe migrations
- [ ] **P10-012** — Per-tenant encryption and retention boundaries; verify key and object namespacing
- [ ] **P10-013** — Transactional concurrency control, compare-and-swap and stale-write prevention
- [ ] **P10-014** — Durable state, rollback resistance and independent checkpoint storage
- [ ] **P10-015** — Cloudflare Workers/D1/R2/Durable Objects limits and production concurrency validation
- [ ] **P10-016** — Cloud secrets management and deployment environment configuration assertions
- [ ] **P10-017** — Cloud provider audit logs exported to independent immutable storage
- [ ] **P10-018** — Bucket policy, public access prevention and object lock where justified
- [ ] **P10-019** — Backup encryption, isolated recovery account, restore credentials and access audit
- [ ] **P10-020** — Deployment artifact digest, provenance and signed config verification
- [ ] **P10-021** — Canary deploy, staged promotion, health gates and rollback controls
- [ ] **P10-022** — Production deploy approvals independent of agent/code generation
- [ ] **P10-023** — Cloudflare account recovery drill, registrar ownership and emergency access
- [ ] **P10-024** — Endpoint/origin access controls, WAF and rate-limit configuration verification
- [ ] **P10-025** — Container base image pinning, minimal nonroot images and no privileged containers
- [ ] **P10-026** — Read-only container filesystem, dropped capabilities, seccomp and MAC profiles
- [ ] **P10-027** — Registry scanning, image signing and admission policy where containers are used
- [ ] **P10-028** — Kubernetes RBAC, network policies, pod security and etcd encryption if applicable
- [ ] **P10-029** — Service mesh identity and policy if complexity warrants it
- [ ] **P10-030** — Infrastructure resource quotas, autoscaling bounds and cost-abuse limits
- [ ] **P10-031** — Multi-region or documented single-region risk; failover and consistency tests
- [ ] **P10-032** — Capacity planning, dependency failure, queue backpressure and graceful degradation
- [ ] **P10-033** — Cloud provider risk, exit plan, portability and vendor outage procedures

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| OpenTofu | [OpenTofu](https://github.com/opentofu/opentofu) | Infrastructure as Code |
| Checkov | [Checkov](https://github.com/bridgecrewio/checkov) | IaC scanning |
| KICS | [KICS](https://github.com/Checkmarx/kics) | IaC scanning alternative |
| Cloud Custodian | [Cloud Custodian](https://github.com/cloud-custodian/cloud-custodian) | Cloud policies |
| Prowler | [Prowler](https://github.com/prowler-cloud/prowler) | Supported cloud posture checks |
| ScoutSuite | [ScoutSuite](https://github.com/nccgroup/ScoutSuite) | Supported cloud audit |
| Trivy | [Trivy](https://github.com/aquasecurity/trivy) | Image/IaC/filesystem scanning |
| Grype | [Grype](https://github.com/anchore/grype) | Vulnerability scanning |
| Kyverno | [Kyverno](https://github.com/kyverno/kyverno) | Kubernetes policy |
| Gatekeeper | [Gatekeeper](https://github.com/open-policy-agent/gatekeeper) | Kubernetes admission policy |
| Cilium | [Cilium](https://github.com/cilium/cilium) | Network policy/observability |
| Falco | [Falco](https://github.com/falcosecurity/falco) | Runtime detection |
| Tetragon | [Tetragon](https://github.com/cilium/tetragon) | Runtime visibility |
| Kube-bench | [Kube-bench](https://github.com/aquasecurity/kube-bench) | Kubernetes baseline |
| Velero | [Velero](https://github.com/vmware-tanzu/velero) | Kubernetes backups if used |

### Standaarden en officiële bronnen

- [CIS Controls](https://www.cisecurity.org/controls)
- [Cloudflare Workers security docs](https://developers.cloudflare.com/workers/)

---

## 11. Application, frontend, browser & API security

- [ ] **P11-001** — OWASP ASVS 5.0 control-by-control assessment; scope L2/L3 by risk
- [ ] **P11-002** — OWASP Top 10 and API Security Top 10 mapping
- [ ] **P11-003** — Strict input schemas, bounded lengths, canonicalization and Unicode handling
- [ ] **P11-004** — Contextual output encoding and safe templating
- [ ] **P11-005** — XSS prevention including DOM-based and stored XSS
- [ ] **P11-006** — Content Security Policy with nonce/hash approach where feasible; minimize unsafe-inline
- [ ] **P11-007** — Trusted Types for DOM sinks where supported
- [ ] **P11-008** — Subresource Integrity for externally loaded assets where applicable
- [ ] **P11-009** — Prevent clickjacking with frame-ancestors and appropriate legacy headers
- [ ] **P11-010** — HSTS after deployment/domain validation; verify HTTPS redirects
- [ ] **P11-011** — Permissions Policy and Referrer Policy
- [ ] **P11-012** — Secure cross-origin policy: CORS allowlist, COOP/COEP/CORP where appropriate
- [ ] **P11-013** — CSRF defense for state-changing browser actions
- [ ] **P11-014** — Cookie scope, SameSite, Secure, HttpOnly and host prefix as appropriate
- [ ] **P11-015** — Session fixation, theft, replay, logout and idle timeout tests
- [ ] **P11-016** — Object-level and function-level authorization; deny by default
- [ ] **P11-017** — Mass assignment and over-posting prevention
- [ ] **P11-018** — SQL injection prevention with parameterized queries
- [ ] **P11-019** — NoSQL/command/template/path injection defense
- [ ] **P11-020** — Server-side request forgery defense including redirects and private address resolution
- [ ] **P11-021** — Open redirect prevention and safe URL parsing
- [ ] **P11-022** — Path traversal, archive extraction and symlink protection
- [ ] **P11-023** — Request smuggling/desync defenses through supported gateway stack
- [ ] **P11-024** — HTTP header injection and response splitting prevention
- [ ] **P11-025** — File upload allowlists, content sniffing, size limits and quarantined processing
- [ ] **P11-026** — Malicious PDF, image, office file and archive handling in isolated worker
- [ ] **P11-027** — Zip bombs, parser exhaustion and decompression limits
- [ ] **P11-028** — Content disarm/reconstruction where justified; preserve original evidence separately
- [ ] **P11-029** — Malware scanning and safe quarantine workflow
- [ ] **P11-030** — Webhook signature verification with raw body, timestamps and replay deduplication
- [ ] **P11-031** — API key hashes at rest, scope, expiry, revocation and rotation
- [ ] **P11-032** — JWT validation: issuer, audience, expiry, algorithm, key selection and replay
- [ ] **P11-033** — OAuth PKCE, redirect URI validation, scope binding and token lifecycle
- [ ] **P11-034** — Request signatures, canonical request formats and replay windows where appropriate
- [ ] **P11-035** — Idempotency keys bound to tenant, endpoint and normalized request body
- [ ] **P11-036** — Pagination and query bounds, request budget and per-object access enforcement
- [ ] **P11-037** — Batch action partial-failure semantics and auditability
- [ ] **P11-038** — API versioning, schema compatibility and breaking change policy
- [ ] **P11-039** — Error sanitization, no stack traces/secrets in user responses
- [ ] **P11-040** — Avoid sensitive data in URLs, query strings, logs and analytics
- [ ] **P11-041** — Cache control for authenticated responses and tenant-specific cache keys
- [ ] **P11-042** — Browser storage restrictions; avoid storing long-lived secrets in localStorage
- [ ] **P11-043** — Service worker integrity and update behavior if used
- [ ] **P11-044** — Dependency minimization and third-party script inventory
- [ ] **P11-045** — Accessibility and human-readable approval terms; anti-dark-pattern design
- [ ] **P11-046** — Localization, currency formatting, decimal rounding and confusable character tests
- [ ] **P11-047** — Secure mobile app if developed: app attestation, keychain, secure storage and MASVS
- [ ] **P11-048** — Secure desktop app if developed: IPC validation, sandbox and signed updates
- [ ] **P11-049** — Public demo segmentation, test-data labeling and prevention of real-money requests
- [ ] **P11-050** — Anti-bot abuse, account creation quotas and safe challenge flows
- [ ] **P11-051** — Safe public error pages and security contact disclosure
- [ ] **P11-052** — Authorized DAST, SAST, IAST where applicable and manual business-logic testing

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Zod | [Zod](https://github.com/colinhacks/zod) | TypeScript schema validation |
| Ajv | [Ajv](https://github.com/ajv-validator/ajv) | JSON Schema validation |
| DOMPurify | [DOMPurify](https://github.com/cure53/DOMPurify) | HTML sanitization where needed |
| OWASP Java Encoder | [OWASP Java Encoder](https://github.com/OWASP/owasp-java-encoder) | Java output encoding if applicable |
| ZAP | [ZAP](https://github.com/zaproxy/zaproxy) | Authorized staging DAST |
| Schemathesis | [Schemathesis](https://github.com/schemathesis/schemathesis) | API property testing |
| RESTler | [RESTler](https://github.com/microsoft/restler-fuzzer) | Authorized API fuzz testing |
| Spectral | [Spectral](https://github.com/stoplightio/spectral) | API linting |
| oasdiff | [oasdiff](https://github.com/oasdiff/oasdiff) | API compatibility |
| ClamAV | [ClamAV](https://github.com/Cisco-Talos/clamav) | Malware screening |
| Dangerzone | [Dangerzone](https://github.com/freedomofpress/dangerzone) | Document conversion isolation reference |
| Playwright | [Playwright](https://github.com/microsoft/playwright) | Browser E2E |
| axe-core | [axe-core](https://github.com/dequelabs/axe-core) | Accessibility testing |

### Standaarden en officiële bronnen

- [OWASP ASVS](https://asvs.owasp.org/)
- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [OWASP API Security](https://owasp.org/www-project-api-security/)
- [OWASP Cheat Sheets](https://cheatsheetseries.owasp.org/)
- [OWASP MASVS](https://mas.owasp.org/)

---

## 12. AI-agent, MCP, model, RAG & autonomous-system security

- [ ] **P12-001** — Explicit separation of AI proposal from deterministic authorization and execution
- [ ] **P12-002** — No model has direct payment credentials or ability to bypass policy
- [ ] **P12-003** — Read/propose-only external MCP by default; deny approve/pay tools
- [ ] **P12-004** — Fine-grained tool allowlists, capability grants, tenant scope and expiry
- [ ] **P12-005** — Typed tool schemas, output validation and strict parameter constraints
- [ ] **P12-006** — Treat prompts, documents, emails, tool responses, webpages and RAG as untrusted data
- [ ] **P12-007** — Direct and indirect prompt injection resilience tests
- [ ] **P12-008** — Multimodal prompt injection via screenshots, PDFs, OCR, QR codes and images
- [ ] **P12-009** — Tool poisoning, malicious tool descriptions and schema-change detection
- [ ] **P12-010** — MCP server identity, provenance, permission review and revocation
- [ ] **P12-011** — MCP OAuth authorization, audience binding and token isolation
- [ ] **P12-012** — Prevent confused deputy, token passthrough and cross-service credential leakage
- [ ] **P12-013** — Per-agent identity, scoped credentials, budgets and controlled delegation
- [ ] **P12-014** — Agent lifecycle inventory, approval for enrollment and revocation
- [ ] **P12-015** — Agent sandbox, filesystem/network constraints, CPU/token/time quotas
- [ ] **P12-016** — Agent memory isolation, retention and unauthorized cross-tenant retrieval tests
- [ ] **P12-017** — RAG source provenance, document ACLs, poisoning detection and index integrity
- [ ] **P12-018** — Vector DB tenant isolation and embedding privacy
- [ ] **P12-019** — Model output treated as untrusted; no direct SQL, shell or financial action
- [ ] **P12-020** — Structured output validation, deterministic rules and independent verification
- [ ] **P12-021** — Model/version inventory and release regression tests
- [ ] **P12-022** — Model provider and fine-tuning supply-chain review
- [ ] **P12-023** — Model weight/artifact provenance where self-hosted
- [ ] **P12-024** — Avoid model loading unsafe serialization formats from untrusted sources
- [ ] **P12-025** — Model extraction, inversion and membership inference threat assessment
- [ ] **P12-026** — Training data licensing, privacy, provenance and poison-resistance controls
- [ ] **P12-027** — Model prompt and output redaction, data minimization and vendor retention policy
- [ ] **P12-028** — AI exfiltration restrictions on outgoing calls, tool results and URLs
- [ ] **P12-029** — Data-loss prevention for financial/PII information in prompts
- [ ] **P12-030** — Limit recursive tool use, loops, uncontrolled delegation and self-modification
- [ ] **P12-031** — Max cost/time/token/action caps and denial-of-wallet defense
- [ ] **P12-032** — Tool retries and idempotency across agent retries and crashes
- [ ] **P12-033** — Cross-agent collusion, identity spoofing, memory manipulation and unauthorized delegation tests
- [ ] **P12-034** — Goal drift, reward hacking, autonomy escalation and unsafe plan detection
- [ ] **P12-035** — Approval required for security policy change, model deployment and new financial tools
- [ ] **P12-036** — Human escalation path for ambiguous invoices or supplier changes
- [ ] **P12-037** — Independent kill switch and emergency agent quarantine
- [ ] **P12-038** — Monitor per-agent behavior, velocity, denied actions and drift
- [ ] **P12-039** — Reproducible eval datasets with frozen held-out sets and contamination checks
- [ ] **P12-040** — Measure false payment, false refusal, escalation, cost and latency rates
- [ ] **P12-041** — Separate offline deterministic tests from live model and provider tests
- [ ] **P12-042** — Red-team known attacks in authorized isolated environments; no live exploitation by default
- [ ] **P12-043** — Regression tests for every confirmed vulnerability; preserve original failing cases
- [ ] **P12-044** — Independent human review of AI-generated security reports and critical code
- [ ] **P12-045** — Anthropic Defense/Mythos or other specialist model access: confirm terms, permitted scope and data handling before use
- [ ] **P12-046** — Do not treat AI review as independent third-party human assurance
- [ ] **P12-047** — Model provider outage/fallback strategy with equal security guarantees or fail closed
- [ ] **P12-048** — MITRE ATLAS, OWASP GenAI Top 10 and Agentic Security control mapping
- [ ] **P12-049** — AI incident response, model rollback, user disclosure and evidence capture

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Promptfoo | [Promptfoo](https://github.com/promptfoo/promptfoo) | AI evaluations and authorized red teaming |
| garak | [garak](https://github.com/NVIDIA/garak) | Model vulnerability evaluations |
| PyRIT | [PyRIT](https://github.com/Azure/PyRIT) | Authorized AI risk testing |
| Inspect AI | [Inspect AI](https://github.com/UKGovernmentBEIS/inspect_ai) | Evaluation framework |
| Giskard | [Giskard](https://github.com/Giskard-AI/giskard) | AI testing; edition review |
| Guardrails AI | [Guardrails AI](https://github.com/guardrails-ai/guardrails) | Output validation |
| NeMo Guardrails | [NeMo Guardrails](https://github.com/NVIDIA/NeMo-Guardrails) | Policy/guardrail experimentation |
| Llama Guard | [Llama Guard](https://github.com/meta-llama/llama-models) | Model-based safety adjunct; licence check |
| MCP TypeScript SDK | [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) | Protocol implementation |
| MCP Inspector | [MCP Inspector](https://github.com/modelcontextprotocol/inspector) | Protocol debugging/testing |
| OPA | [OPA](https://github.com/open-policy-agent/opa) | Deterministic policy |
| Atheris | [Atheris](https://github.com/google/atheris) | Python fuzzing where applicable |

### Standaarden en officiële bronnen

- [OWASP GenAI](https://genai.owasp.org/)
- [OWASP agentic application risks](https://genai.owasp.org/2025/12/09/owasp-genai-security-project-releases-top-10-risks-and-mitigations-for-agentic-ai-security/)
- [MITRE ATLAS](https://atlas.mitre.org/)
- [NIST AI RMF](https://www.nist.gov/itl/ai-risk-management-framework)
- [MCP specification](https://modelcontextprotocol.io/specification/)

---

## 13. Payment authorization, fraud, transaction integrity & financial rails

- [ ] **P13-001** — Exact amount, currency, payee, account, invoice, rail, fee, FX and policy-version binding
- [ ] **P13-002** — Deterministic policy before any money-out side effect
- [ ] **P13-003** — Enforce authorized state transitions and atomic approve/execute guards
- [ ] **P13-004** — Default deny for unsupported or incomplete financial terms
- [ ] **P13-005** — Integer minor units or explicit decimal math; zero tolerance for rounding ambiguity
- [ ] **P13-006** — Currency exponent validation and FX quote expiry, rate and slippage limits
- [ ] **P13-007** — Payee identity normalization and confusable/unicode tests
- [ ] **P13-008** — New supplier onboarding verification and first-payment step-up
- [ ] **P13-009** — Bank-account change quarantine and independent out-of-band verification
- [ ] **P13-010** — Verification of Payee/Confirmation of Payee where supported
- [ ] **P13-011** — Supplier identity and invoice authenticity checks; PO/receipt match where applicable
- [ ] **P13-012** — Duplicate invoice prevention across normalized supplier, invoice, entity and rail
- [ ] **P13-013** — Restore-safe deterministic request IDs, attempts and external idempotency
- [ ] **P13-014** — Idempotency scope and collision tests across tenants, retry, changed terms and recovery
- [ ] **P13-015** — Do not reissue uncertain transfer before rail reconciliation
- [ ] **P13-016** — Lost response, timeout, crash-after-send and delayed-webhook recovery
- [ ] **P13-017** — Write-ahead durable intent record and saga/state machine for partial failures
- [ ] **P13-018** — Payment holds, cash floor, available balance and reservations with atomic enforcement
- [ ] **P13-019** — Concurrent agent spending and cross-rail budget race tests
- [ ] **P13-020** — Per-agent, per-user, per-tenant, per-payee and global limits
- [ ] **P13-021** — Rolling velocity windows, burst caps and aggregate limits across payees
- [ ] **P13-022** — Anomaly detection: amount deviation, supplier age, frequency, region and unusual timing
- [ ] **P13-023** — Four-eyes requirements for risky/unusual payments with genuine independent human approval
- [ ] **P13-024** — Beneficiary allowlists, currency/rail restrictions and geographic rules
- [ ] **P13-025** — Card controls: MCC, merchant, amount, period, single-use credentials, default freeze
- [ ] **P13-026** — Real-time remote authorization where rail supports it; fail-safe timeout decision
- [ ] **P13-027** — Merchant identity, token binding, reuse refusal and card credential protection
- [ ] **P13-028** — Airwallex, Visa/Airi, Alta/x402 and other rails: verify exact documented semantics
- [ ] **P13-029** — Bank-side final enforcement independent of application where possible
- [ ] **P13-030** — Provider credentials isolated in restricted execution service; no arbitrary agent access
- [ ] **P13-031** — Provider request/response authenticity, webhook verification, dedup and ordering
- [ ] **P13-032** — External transfer record reconciled with exact approved terms and bank result
- [ ] **P13-033** — Distinguish authorized, submitted, paid, settled, failed, reversed and disputed
- [ ] **P13-034** — Late failure, reversal, partial settlement, refund and chargeback state handling
- [ ] **P13-035** — Refund authorization limits and prevent refund to unauthorized destination
- [ ] **P13-036** — Payout cancellation/cooldown and emergency freeze where rail actually supports it
- [ ] **P13-037** — Document unavoidable irrevocable transfer limitations
- [ ] **P13-038** — Cross-rail consistency, duplicate settlement and split-payment bypass tests
- [ ] **P13-039** — Multi-entity and cross-tenant segregation of funds and accounting records
- [ ] **P13-040** — Independent reconciliation across bank, ledger, ERP and payment processor
- [ ] **P13-041** — Double-entry accounting per currency, balanced journals and immutable postings
- [ ] **P13-042** — Period locks, corrections via reversal and audit trail rather than silent editing
- [ ] **P13-043** — Accounts receivable, payable, FX gain/loss and fee accounting consistency
- [ ] **P13-044** — ERP master-of-record modes and reconciliation of conflicting sources
- [ ] **P13-045** — Reconciliation exceptions queue, role segregation and owner sign-off
- [ ] **P13-046** — Fraud operations: supplier impersonation, BEC, CEO fraud, invoice alteration, refund abuse
- [ ] **P13-047** — Beneficiary sanctions/AML/KYC obligations: determine role and licensed partner responsibilities
- [ ] **P13-048** — Transaction monitoring, suspicious activity escalation and recordkeeping where legally required
- [ ] **P13-049** — Card data scope minimization; tokenization and no unnecessary PAN/CVV storage
- [ ] **P13-050** — Liquidity/treasury risk, overdraft prevention and reserve monitoring
- [ ] **P13-051** — Operational payment reconciliation, daily close and exception ownership
- [ ] **P13-052** — Customer disputes, mistaken-payment procedures and unauthorized transaction response
- [ ] **P13-053** — Test rails with provider-approved sandbox scenarios and controlled production validation only after approvals
- [ ] **P13-054** — Clearly label simulated merchant, settlement, second approver and test money

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| TigerBeetle | [TigerBeetle](https://github.com/tigerbeetle/tigerbeetle) | Financial database design alternative |
| Formance Ledger | [Formance Ledger](https://github.com/formancehq/ledger) | Ledger implementation reference |
| Apache Fineract | [Apache Fineract](https://github.com/apache/fineract) | Financial platform reference |
| Mojaloop | [Mojaloop](https://github.com/mojaloop) | Payments interoperability reference |
| Temporal | [Temporal](https://github.com/temporalio/temporal) | Durable workflow alternative |
| Restate | [Restate](https://github.com/restatedev/restate) | Durable execution alternative; licence review |
| OPA | [OPA](https://github.com/open-policy-agent/opa) | Policy |
| Dinero.js | [Dinero.js](https://github.com/dinerojs/dinero.js) | Money representation reference |
| decimal.js | [decimal.js](https://github.com/MikeMcl/decimal.js) | Decimal arithmetic |
| OpenSanctions | [OpenSanctions](https://github.com/opensanctions/opensanctions) | Screening data tooling; commercial data terms check |

### Standaarden en officiële bronnen

- [Airwallex API docs](https://www.airwallex.com/docs)
- [Visa Intelligent Commerce](https://developer.visa.com/)
- [PCI SSC standards](https://www.pcisecuritystandards.org/standards/)
- [ISO 20022](https://www.iso20022.org/)
- [European Payments Council](https://www.europeanpaymentscouncil.eu/)

---

## 14. Audit integrity, independent verification, transparency & notaries

- [ ] **P14-001** — Append-only security and financial audit records with canonical serialization
- [ ] **P14-002** — Hash-chain every event with sequence, previous hash, tenant and event type
- [ ] **P14-003** — Signed checkpoints with pinned trusted public keys and rotation proofs
- [ ] **P14-004** — Hybrid signatures on new evidence where appropriate and explicit historical compatibility
- [ ] **P14-005** — Prevent checkpoint downgrade, deletion, truncation, replay and split-view equivocation
- [ ] **P14-006** — External immutable checkpoint storage outside primary administrator trust boundary
- [ ] **P14-007** — Independent monotonic state/witness to detect rollback of ledger and checkpoints together
- [ ] **P14-008** — Notary quorum with separately administered keys, accounts and infrastructure
- [ ] **P14-009** — Witness identity, quorum policy, membership change and revocation protocol
- [ ] **P14-010** — Avoid treating several services under one administrator as independent trust domains
- [ ] **P14-011** — Transparency logs with Merkle inclusion/consistency proofs and monitor/gossip design
- [ ] **P14-012** — Signed evidence bundles, manifests, file digests and provenance
- [ ] **P14-013** — Offline proof verifier with explicit valid/invalid/not-checked statuses
- [ ] **P14-014** — Proof bundle input size limits, malformed archive and parser security
- [ ] **P14-015** — Independent verifier implementation and differential tests
- [ ] **P14-016** — Bind approval proof to exact financial terms and provider record without leaking PII
- [ ] **P14-017** — Reliable timestamping; document difference between local time, signed time and trusted timestamp
- [ ] **P14-018** — RFC 3161 trusted timestamping where appropriate
- [ ] **P14-019** — Long-term archival validation, key rotation and timestamp renewal
- [ ] **P14-020** — External audit anchoring on chain optional; no assumption that blockchain verifies upstream truth
- [ ] **P14-021** — Separate public hashes from sensitive raw evidence; privacy and retention analysis
- [ ] **P14-022** — Evidence chain of custody and redaction without invalidating verification
- [ ] **P14-023** — External reviewer read-only access and export with tenant scope
- [ ] **P14-024** — Audit log availability, independent backups and forensic preservation
- [ ] **P14-025** — Verify audit continuity after restore, migration, key compromise and outage
- [ ] **P14-026** — Reproducible audit reports with release commit, environment, tool versions and raw outputs
- [ ] **P14-027** — Control coverage and evidence freshness dashboards, explicitly distinguish simulation from production

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Trillian | [Trillian](https://github.com/google/trillian) | Merkle transparency logs |
| Tessera | [Tessera](https://github.com/transparency-dev/tessera) | Transparency log tooling |
| Rekor | [Rekor](https://github.com/sigstore/rekor) | Artifact transparency log |
| Sigsum | [Sigsum](https://github.com/sigsum) | Witnessed transparency research |
| immudb | [immudb](https://github.com/codenotary/immudb) | Tamper-evident data store alternative |
| in-toto | [in-toto](https://github.com/in-toto/in-toto) | Evidence attestations |
| OpenTimestamps | [OpenTimestamps](https://github.com/opentimestamps) | Timestamping ecosystem |

### Standaarden en officiële bronnen

- [RFC 3161](https://www.rfc-editor.org/rfc/rfc3161)
- [Transparency.dev](https://transparency.dev/)
- [Sigstore](https://www.sigstore.dev/)

---

## 15. Data protection, privacy, databases, backup & recovery

- [ ] **P15-001** — Data inventory, classification, processing purposes and ownership
- [ ] **P15-002** — Data flow and lawful basis mapping; record of processing activities
- [ ] **P15-003** — Data minimization by default, purpose limitation and retention periods
- [ ] **P15-004** — Privacy-by-design and privacy-by-default settings
- [ ] **P15-005** — Encryption in transit and at rest; sensitive field encryption
- [ ] **P15-006** — Per-tenant keys, data isolation and key access policy
- [ ] **P15-007** — Pseudonymization, tokenization and selective disclosure where appropriate
- [ ] **P15-008** — Separate test data from real data; synthetic datasets for public demos
- [ ] **P15-009** — No customer financial data in repository, CI artifacts or screenshots
- [ ] **P15-010** — PII and secret discovery in logs, backups, prompts, metrics and object stores
- [ ] **P15-011** — Data Loss Prevention and outbound sharing restrictions
- [ ] **P15-012** — Data residency, cross-border transfers and subprocessors inventory
- [ ] **P15-013** — Data processing agreements, SCCs and transfer impact assessment when needed
- [ ] **P15-014** — Data subject access, rectification, portability, restriction and erasure workflows
- [ ] **P15-015** — Identity verification for data requests without overcollection
- [ ] **P15-016** — Retention schedule per data category, tenant and legal obligation
- [ ] **P15-017** — Legal holds, accounting record retention and documented exceptions to erasure
- [ ] **P15-018** — Delete derived data, sessions, exports, indexes and third-party copies where applicable
- [ ] **P15-019** — Backup retention and documented deletion limitations
- [ ] **P15-020** — Secure export with short-lived signed links, manifests and access logging
- [ ] **P15-021** — Avoid public object storage or sensitive export URLs in logs
- [ ] **P15-022** — Database backups with encrypted independent storage and key custody
- [ ] **P15-023** — Point-in-time recovery, tested restore, integrity validation and reconciliation
- [ ] **P15-024** — Immutable/offline backups and ransomware resilience
- [ ] **P15-025** — Cross-tenant backup/restore access control and no identity duplication
- [ ] **P15-026** — Disaster recovery tabletop, destructive lab recovery and real infrastructure drill
- [ ] **P15-027** — Measure RPO/RTO, define service objectives and verify restore against them
- [ ] **P15-028** — Storage corruption detection and checksums; database integrity checks
- [ ] **P15-029** — Schema migration rollback plan and safe forward migrations
- [ ] **P15-030** — Least-privilege database roles, parameterized access and auditing
- [ ] **P15-031** — DPIA where required; privacy review of AI model processing and monitoring
- [ ] **P15-032** — Vendor access restrictions, confidentiality and offboarding
- [ ] **P15-033** — Incident breach notification procedure with applicable deadlines and legal review
- [ ] **P15-034** — Privacy-safe analytics, differential privacy or ZK proofs only where useful

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Microsoft Presidio | [Microsoft Presidio](https://github.com/microsoft/presidio) | PII detection/redaction |
| OpenDLP | [OpenDLP](https://github.com/ezarko/opendlp) | Legacy reference; verify maintenance before use |
| restic | [restic](https://github.com/restic/restic) | Encrypted backups |
| BorgBackup | [BorgBackup](https://github.com/borgbackup/borg) | Backup alternative |
| Kopia | [Kopia](https://github.com/kopia/kopia) | Backup alternative |
| Litestream | [Litestream](https://github.com/benbjohnson/litestream) | SQLite replication where applicable |
| pgBackRest | [pgBackRest](https://github.com/pgbackrest/pgbackrest) | PostgreSQL backup if used |
| OpenMetadata | [OpenMetadata](https://github.com/open-metadata/OpenMetadata) | Data inventory/catalogue |
| OpenLineage | [OpenLineage](https://github.com/OpenLineage/OpenLineage) | Data lineage |

### Standaarden en officiële bronnen

- [GDPR official text](https://eur-lex.europa.eu/eli/reg/2016/679/oj)
- [EDPB](https://www.edpb.europa.eu/)
- [Singapore PDPC](https://www.pdpc.gov.sg/)

---

## 16. GitHub governance, developer security & access management

- [ ] **P16-001** — Organization ownership, business-controlled recovery and documented administrator identities
- [ ] **P16-002** — Mandatory phishing-resistant MFA for maintainers and administrators
- [ ] **P16-003** — Minimal collaborators, periodic access review and immediate offboarding
- [ ] **P16-004** — Protected default branch and protected release tags using GitHub rulesets
- [ ] **P16-005** — Require pull requests, successful required checks, independent human review and CODEOWNERS
- [ ] **P16-006** — Require review of security-sensitive paths, workflow changes and dependency updates
- [ ] **P16-007** — Restrict direct pushes, force pushes, branch deletion and administrator bypass
- [ ] **P16-008** — Dismiss stale approvals after changes, require review of latest push
- [ ] **P16-009** — Require signed commits/tags where appropriate; verify signing identity and key lifecycle
- [ ] **P16-010** — Restrict who can create releases and publish packages; immutable releases
- [ ] **P16-011** — Separate development, release and production deployment authority
- [ ] **P16-012** — Fine-grained GitHub tokens and GitHub Apps; inventory and rotate credentials
- [ ] **P16-013** — Restrict third-party GitHub Actions to reviewed allowlist
- [ ] **P16-014** — Pin actions to full commit SHAs; review transitive actions and trusted exceptions
- [ ] **P16-015** — Workflow permissions read-only by default; grant minimum per job
- [ ] **P16-016** — Avoid untrusted PR code running with secrets or write tokens; review pull_request_target usage
- [ ] **P16-017** — Protect self-hosted runners from untrusted jobs; ephemeral clean runners where feasible
- [ ] **P16-018** — Restrict workflow command injection via event inputs and shell interpolation
- [ ] **P16-019** — Environment protection rules, required deployment approvers and branch restrictions
- [ ] **P16-020** — Audit-log collection, suspicious account activity alerts and webhook review
- [ ] **P16-021** — Enable security advisories, private reporting and coordinated vulnerability disclosure
- [ ] **P16-022** — Enable secret scanning, push protection and historical secret remediation where available
- [ ] **P16-023** — Enable dependency graph, Dependabot alerts and dependency review gates
- [ ] **P16-024** — Enable code scanning and define merge-blocking severity policy
- [ ] **P16-025** — Review repository visibility, forks, issue attachments, CI logs and secret leakage
- [ ] **P16-026** — Review repository integrations, deploy keys, webhooks and OAuth applications
- [ ] **P16-027** — Repository backup/mirror with access restriction and restore drill
- [ ] **P16-028** — Document contributor onboarding, reviewer expectations, DCO/CLA where appropriate
- [ ] **P16-029** — Security.md, GOVERNANCE.md, CONTRIBUTING.md, CODEOWNERS, LICENSE, ROADMAP.md, CHANGELOG.md
- [ ] **P16-030** — Code of conduct, support channels, funding disclosure and maintainer succession plan
- [ ] **P16-031** — License compliance with SPDX identifiers and REUSE policy
- [ ] **P16-032** — Public security claims linked to commit-pinned evidence, not just mutable badge links
- [ ] **P16-033** — Monitor GitHub settings as evidence; do not infer settings from workflow files alone

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| OpenSSF Scorecard | [OpenSSF Scorecard](https://github.com/ossf/scorecard) | Repository hygiene checks |
| OpenSSF Best Practices | [OpenSSF Best Practices](https://github.com/coreinfrastructure/best-practices-badge) | Best-practice assessment |
| OpenSSF OSPS Baseline | [OpenSSF OSPS Baseline](https://github.com/ossf/security-baseline) | Open-source project controls |
| gittuf | [gittuf](https://github.com/gittuf/gittuf) | Git policy/provenance research |
| Allstar | [Allstar](https://github.com/ossf/allstar) | GitHub policy enforcement |
| GitHub CLI | [GitHub CLI](https://github.com/cli/cli) | Authorized automation and evidence collection |
| REUSE | [REUSE](https://github.com/fsfe/reuse-tool) | License metadata checks |
| actionlint | [actionlint](https://github.com/rhysd/actionlint) | Workflow linting |
| zizmor | [zizmor](https://github.com/zizmorcore/zizmor) | GitHub Actions security analysis |

### Standaarden en officiële bronnen

- [GitHub security documentation](https://docs.github.com/en/code-security)
- [OpenSSF Baseline](https://baseline.openssf.org/)
- [OpenSSF Best Practices](https://www.bestpractices.dev/)

---

## 17. Software supply chain, dependencies, packaging & releases

- [ ] **P17-001** — Inventory direct/transitive dependencies, runtimes, tools, images and external scripts
- [ ] **P17-002** — Pin dependency versions and use lockfiles with integrity verification
- [ ] **P17-003** — Assess maintainer reputation, maintenance activity, ownership transfers and package provenance
- [ ] **P17-004** — Review typosquatting, dependency confusion and malicious package threats
- [ ] **P17-005** — Restrict package registries and scopes; use trusted publishing and provenance where available
- [ ] **P17-006** — Review install scripts, native addons and build-time network access
- [ ] **P17-007** — Automated dependency updates with tests and human security review
- [ ] **P17-008** — Vulnerability scanning against OSV, CVE and ecosystem advisories
- [ ] **P17-009** — CISA KEV and EPSS-informed remediation where applicable
- [ ] **P17-010** — SBOM for app, OS, SDKs, container and hardware firmware artifacts
- [ ] **P17-011** — CycloneDX and/or SPDX format; generate at build and match release digest
- [ ] **P17-012** — CBOM for crypto dependencies and protocol algorithms
- [ ] **P17-013** — VEX documents with evidence for not-affected claims and expiry/review policy
- [ ] **P17-014** — License inventory, redistribution obligations and incompatible-license policy
- [ ] **P17-015** — Reproducible source archive and actual executable/image build verification separately
- [ ] **P17-016** — Hermetic or controlled build inputs, isolated ephemeral builders and minimal network access
- [ ] **P17-017** — SLSA Build provenance for actual distributed artifacts; independent verification
- [ ] **P17-018** — Sigstore/cosign signing and identity-pinned attestation verification
- [ ] **P17-019** — in-toto attestations for build, test, review and release steps
- [ ] **P17-020** — SHA-256 checksums, signed manifests and artifact integrity verification
- [ ] **P17-021** — Signed tags, immutable release assets and version consistency across packages
- [ ] **P17-022** — Gate releases on exact tagged commit, required CI checks and verified artifacts
- [ ] **P17-023** — Prevent workflow_dispatch branch/tag confusion and provenance mismatch
- [ ] **P17-024** — SLSA provenance levels scoped to verified artifact, not entire organization/product
- [ ] **P17-025** — Rebuild artifacts independently from exact commit and compare output
- [ ] **P17-026** — SBOM deterministic output or explicitly documented normalization
- [ ] **P17-027** — Build-time secret isolation and no secrets in packaged artifacts
- [ ] **P17-028** — Binary/container/source release signing and verification instructions
- [ ] **P17-029** — Secure package publishing for npm, PyPI, MCP registry and n8n if applicable
- [ ] **P17-030** — Publish SDK package metadata, provenance, checksums and test install from registry
- [ ] **P17-031** — API/SDK compatibility tests and semantic versioning enforcement
- [ ] **P17-032** — Deprecation policy, migrations, end-of-life and vulnerability support windows
- [ ] **P17-033** — Release notes, known limitations, security fixes and CVE references
- [ ] **P17-034** — Rollback tested without restoring revoked credentials or repeating financial actions
- [ ] **P17-035** — Independent nightly verification of current release artifacts and provenance
- [ ] **P17-036** — Artifact archive retention, transparency and verified download instructions
- [ ] **P17-037** — Open-source dependency fork policy; avoid unnecessary forks and abandoned tooling

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| SLSA | [SLSA](https://github.com/slsa-framework/slsa) | Supply chain specification |
| SLSA GitHub generator | [SLSA GitHub generator](https://github.com/slsa-framework/slsa-github-generator) | Provenance generation |
| SLSA verifier | [SLSA verifier](https://github.com/slsa-framework/slsa-verifier) | Verify provenance |
| Cosign | [Cosign](https://github.com/sigstore/cosign) | Artifact signing |
| in-toto | [in-toto](https://github.com/in-toto/in-toto) | Supply chain attestations |
| Syft | [Syft](https://github.com/anchore/syft) | SBOM |
| CycloneDX | [CycloneDX](https://github.com/CycloneDX) | SBOM ecosystem |
| SPDX | [SPDX](https://github.com/spdx) | SBOM standards/tools |
| OpenVEX | [OpenVEX](https://github.com/openvex) | VEX tooling |
| OSV Scanner | [OSV Scanner](https://github.com/google/osv-scanner) | Vulnerability scan |
| Renovate | [Renovate](https://github.com/renovatebot/renovate) | Dependency updates |
| Dependabot Core | [Dependabot Core](https://github.com/dependabot/dependabot-core) | Dependency updates |
| GuardDog | [GuardDog](https://github.com/DataDog/guarddog) | Malicious package signals |
| GUAC | [GUAC](https://github.com/guacsec/guac) | Supply chain evidence graph |
| Harden-Runner | [Harden-Runner](https://github.com/step-security/harden-runner) | CI egress and monitoring; edition check |
| Reproducible Builds | [Reproducible Builds](https://reproducible-builds.org/) | Build verification community |

### Standaarden en officiële bronnen

- [SLSA](https://slsa.dev/)
- [CycloneDX](https://cyclonedx.org/)
- [SPDX](https://spdx.dev/)
- [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)
- [FIRST EPSS](https://www.first.org/epss/)

---

## 18. Secure development, testing, fuzzing & independent validation

- [ ] **P18-001** — Secure SDLC with security design and review at every change
- [ ] **P18-002** — Maintain language/runtime/compiler support policy and secure build flags
- [ ] **P18-003** — Use memory-safe languages for new privileged code where feasible
- [ ] **P18-004** — SAST with language-specific rules and custom finance invariants
- [ ] **P18-005** — Dependency scanning, IaC scanning, secret scanning and binary scanning
- [ ] **P18-006** — DAST only against approved isolated staging targets
- [ ] **P18-007** — IAST/runtime instrumentation where practical
- [ ] **P18-008** — Manual white-box code review of payment, authorization, cryptography and OS trust boundaries
- [ ] **P18-009** — Manual business logic review beyond generic vulnerability scanners
- [ ] **P18-010** — Unit, integration, contract, end-to-end and browser tests
- [ ] **P18-011** — Property-based tests of all security invariants, not just happy paths
- [ ] **P18-012** — Mutation testing for critical modules; disclose raw score and equivalent/unreachable classifications
- [ ] **P18-013** — Coverage by statements, branches, functions and critical-path requirements; avoid misleading aggregate coverage
- [ ] **P18-014** — Fuzz parser, API, crypto encodings, PDF/OCR, canonicalization and protocol state machines
- [ ] **P18-015** — Coverage-guided fuzzing, crash triage, corpus minimization and regression cases
- [ ] **P18-016** — Differential tests across implementations and independent proof verifiers
- [ ] **P18-017** — Concurrency, race conditions, lost updates and double-spend tests
- [ ] **P18-018** — Stateful testing across process restarts, backup restores and partial failures
- [ ] **P18-019** — Fault injection in authorized isolated environments for storage/network/provider errors
- [ ] **P18-020** — Chaos engineering with blast-radius and safety controls
- [ ] **P18-021** — Long-duration soak tests, resource leaks and peak-load stress testing
- [ ] **P18-022** — Resource exhaustion and denial-of-wallet tests
- [ ] **P18-023** — Cross-platform CI: Linux, Windows, macOS where supported
- [ ] **P18-024** — Browser compatibility: Chromium, Firefox, WebKit and genuine devices
- [ ] **P18-025** — Hardware-in-the-loop tests and physical provisioning/recovery evidence
- [ ] **P18-026** — Negative tests for every refused action and unauthorized role
- [ ] **P18-027** — Regression suite for every confirmed bug and vulnerability
- [ ] **P18-028** — Held-out test corpora frozen before evaluation; distinguish reruns from blind evaluation
- [ ] **P18-029** — Reproduce tests at the exact release commit with documented environment
- [ ] **P18-030** — CI test integrity: prevent skipped tests, stale fixtures, flaky green results and evidence drift
- [ ] **P18-031** — Measure test duration, flakiness, failure reproduction and test coverage gaps
- [ ] **P18-032** — Security test data synthetic or appropriately anonymized
- [ ] **P18-033** — Independent penetration test with written scope and authorized environments
- [ ] **P18-034** — Independent cryptographic protocol review, firmware review and hardware assessment
- [ ] **P18-035** — Responsible disclosure workflow, triage, remediation, retest and advisory publication
- [ ] **P18-036** — Track residual findings with owner, scope, acceptance and expiry
- [ ] **P18-037** — AI-assisted code review with human verification, no secret sharing without authorization

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| CodeQL | [CodeQL](https://github.com/github/codeql) | Semantic code analysis |
| Semgrep | [Semgrep](https://github.com/semgrep/semgrep) | Static analysis; rule licences check |
| Gitleaks | [Gitleaks](https://github.com/gitleaks/gitleaks) | Secret scanning |
| TruffleHog | [TruffleHog](https://github.com/trufflesecurity/trufflehog) | Secret discovery; licence check |
| StrykerJS | [StrykerJS](https://github.com/stryker-mutator/stryker-js) | Mutation testing |
| fast-check | [fast-check](https://github.com/dubzzz/fast-check) | Property tests |
| Hypothesis | [Hypothesis](https://github.com/HypothesisWorks/hypothesis) | Python property tests |
| Jazzer.js | [Jazzer.js](https://github.com/CodeIntelligenceTesting/jazzer.js) | JS fuzzing |
| Jazzer | [Jazzer](https://github.com/CodeIntelligenceTesting/jazzer) | JVM fuzzing |
| AFL++ | [AFL++](https://github.com/AFLplusplus/AFLplusplus) | Native fuzzing |
| OSS-Fuzz | [OSS-Fuzz](https://github.com/google/oss-fuzz) | Continuous fuzzing ecosystem |
| cargo-fuzz | [cargo-fuzz](https://github.com/rust-fuzz/cargo-fuzz) | Rust fuzzing |
| Honggfuzz | [Honggfuzz](https://github.com/google/honggfuzz) | Native fuzzing alternative |
| Vitest | [Vitest](https://github.com/vitest-dev/vitest) | JS tests |
| Testcontainers | [Testcontainers](https://github.com/testcontainers) | Integration environments |
| Toxiproxy | [Toxiproxy](https://github.com/Shopify/toxiproxy) | Network failure simulation |
| Chaos Mesh | [Chaos Mesh](https://github.com/chaos-mesh/chaos-mesh) | Authorized chaos tests if Kubernetes |
| k6 | [k6](https://github.com/grafana/k6) | Load testing |
| Locust | [Locust](https://github.com/locustio/locust) | Load testing alternative |

### Standaarden en officiële bronnen

- [NIST SSDF](https://csrc.nist.gov/projects/ssdf)
- [OWASP Testing Guide](https://owasp.org/www-project-web-security-testing-guide/)

---

## 19. Formal verification, protocol correctness & high-assurance engineering

- [ ] **P19-001** — Formal specification of payment authorization, state transitions and execution invariants
- [ ] **P19-002** — Model approval, cancellation, retry, reconciliation, recovery and policy changes
- [ ] **P19-003** — Model concurrent budgets and cross-rail financial consistency
- [ ] **P19-004** — Model malicious agent, compromised browser, compromised primary backend and rollback adversaries
- [ ] **P19-005** — Model notary quorum, conflicting statements, witness revocation and split-view behavior
- [ ] **P19-006** — Formal specification of hybrid enrollment, authorization, key rotation and recovery protocols
- [ ] **P19-007** — Prove or model-check absence of classical-only downgrade and signature substitution
- [ ] **P19-008** — Specify authentication, secrecy, replay resistance and transaction agreement properties
- [ ] **P19-009** — State-space exploration with documented bounds, assumptions and uncovered cases
- [ ] **P19-010** — Connect formal specification to actual implementation via trace/refinement or generated tests
- [ ] **P19-011** — Differentially test implementation traces against model transitions
- [ ] **P19-012** — Prove money arithmetic, bounds and deterministic request ID properties where applicable
- [ ] **P19-013** — Specify cryptographic assumptions and verify protocol logic with specialist tools
- [ ] **P19-014** — Use SMT solvers for authorization constraints, invariants and edge-case generation
- [ ] **P19-015** — Formalize key state machine and lifecycle, including compromise and emergency recovery
- [ ] **P19-016** — Verify security policy equivalence across engine, OPA, API and bank-side controls
- [ ] **P19-017** — Use bounded model checking or proof tooling for native signing/firmware code if appropriate
- [ ] **P19-018** — Verify compiler/runtime assumptions; do not equate abstract proof with whole-system verification
- [ ] **P19-019** — Proof reproducibility, version-pinned tools, proof logs and independent review
- [ ] **P19-020** — Maintain proof obligation register and map changes to re-verification requirements

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| TLA+ | [TLA+](https://github.com/tlaplus/tlaplus) | State-machine model checking |
| Apalache | [Apalache](https://github.com/apalache-mc/apalache) | Symbolic TLA+ checking |
| Dafny | [Dafny](https://github.com/dafny-lang/dafny) | Program verification |
| Z3 | [Z3](https://github.com/Z3Prover/z3) | SMT solving |
| Alloy | [Alloy](https://github.com/AlloyTools/org.alloytools.alloy) | Relational models |
| Tamarin | [Tamarin](https://github.com/tamarin-prover/tamarin-prover) | Protocol analysis |
| ProVerif | [ProVerif](https://bblanche.gitlabpages.inria.fr/proverif/) | Protocol analysis |
| Lean | [Lean](https://github.com/leanprover/lean4) | Theorem proving |
| Rocq | [Rocq](https://github.com/rocq-prover/rocq) | Proof assistant |
| Kani | [Kani](https://github.com/model-checking/kani) | Rust model checking |
| CBMC | [CBMC](https://github.com/diffblue/cbmc) | C/C++ bounded model checking |
| Frama-C | [Frama-C](https://git.frama-c.com/pub/frama-c) | C analysis |
| F* | [F*](https://github.com/FStarLang/FStar) | Verification-oriented language |
| HACL* | [HACL*](https://github.com/hacl-star/hacl-star) | Verified crypto reference |

### Standaarden en officiële bronnen

- [TLA+](https://lamport.azurewebsites.net/tla/tla.html)
- [Dafny](https://dafny.org/)

---

## 20. Purser Sentinel: monitoring, SOC, detection, incident response & forensics

- [ ] **P20-001** — Central asset and security event inventory across OS, hardware, cloud, repo, AI, payments and rails
- [ ] **P20-002** — Structured event schema with tenant, actor, action, result, timestamp and correlation ID
- [ ] **P20-003** — Security telemetry redaction: no keys, sensitive payment details or unnecessary PII
- [ ] **P20-004** — Independent append-only log export with integrity and access controls
- [ ] **P20-005** — SIEM ingestion, detection rules and alert deduplication
- [ ] **P20-006** — EDR/XDR capabilities evaluated against actual endpoint threat model
- [ ] **P20-007** — NDR, IDS/IPS and network flow analysis where visibility exists
- [ ] **P20-008** — File integrity monitoring, OS configuration drift and attestation monitoring
- [ ] **P20-009** — Cloud IAM and GitHub administrative activity monitoring
- [ ] **P20-010** — User/entity/agent behavior analytics with privacy-safe baselines
- [ ] **P20-011** — Payment anomalies, unusual approvals, supplier changes and policy modifications
- [ ] **P20-012** — Alert on credential enrollment, revocation, recovery, new device and privilege elevation
- [ ] **P20-013** — Alert on failed attestations, boot changes, firmware rollback and unexpected key use
- [ ] **P20-014** — Alert on hybrid signature failure, crypto downgrade, key mismatch and proof inconsistencies
- [ ] **P20-015** — Monitor independent witness/notary availability, divergence and quorum health
- [ ] **P20-016** — Monitor reconciliation failures, held funds, duplicate requests and provider outages
- [ ] **P20-017** — Threat intelligence ingestion from trusted feeds, CVE, KEV, EPSS and vendor advisories
- [ ] **P20-018** — MITRE ATT&CK/ATLAS coverage and detection test evidence
- [ ] **P20-019** — Sigma detection rules and rule versioning where useful
- [ ] **P20-020** — Canaries/tripwires in owned environments with safe alert handling
- [ ] **P20-021** — SOAR automation bounded by explicit capabilities and human oversight
- [ ] **P20-022** — Automatic containment of suspect agents/devices with auditable reversible controls
- [ ] **P20-023** — Emergency payment freeze, credential revocation and access suspension
- [ ] **P20-024** — Incident severity taxonomy, incident commander and escalation contacts
- [ ] **P20-025** — Playbooks for account takeover, supplier fraud, cloud compromise, key leak, data breach, model abuse, hardware theft
- [ ] **P20-026** — Preserve forensic evidence, chain of custody and trusted timestamps
- [ ] **P20-027** — Separate forensic copies and access restrictions; legal/privacy approval for collection
- [ ] **P20-028** — Containment, eradication, recovery, post-incident review and customer communication
- [ ] **P20-029** — Incident notification to partners, regulators and customers as required by contract/law
- [ ] **P20-030** — 24/7 monitoring arrangements where required; define actual response coverage honestly
- [ ] **P20-031** — On-call ownership, paging, escalation, acknowledgment and resolution metrics
- [ ] **P20-032** — SLIs/SLOs for uptime, latency, authorization and reconciliation correctness
- [ ] **P20-033** — Security metrics: detection coverage, incident response time, patch time and unresolved findings
- [ ] **P20-034** — Synthetic monitoring of approved sandbox workflows, no production-money side effects
- [ ] **P20-035** — Availability and cost monitoring, billing alerts and resource limits
- [ ] **P20-036** — Tabletop exercises and recovery drills with measured outcomes
- [ ] **P20-037** — Vulnerability management and tracked remediation evidence
- [ ] **P20-038** — Threat hunting and independent detection validation only in authorized environments

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Wazuh | [Wazuh](https://github.com/wazuh/wazuh) | Endpoint monitoring/SIEM |
| Security Onion | [Security Onion](https://github.com/Security-Onion-Solutions/securityonion) | SOC platform; licence check |
| osquery | [osquery](https://github.com/osquery/osquery) | Host telemetry |
| Velociraptor | [Velociraptor](https://github.com/Velocidex/velociraptor) | Authorized endpoint forensics |
| Falco | [Falco](https://github.com/falcosecurity/falco) | Runtime detection |
| OpenSearch | [OpenSearch](https://github.com/opensearch-project/OpenSearch) | Log search |
| OpenTelemetry | [OpenTelemetry](https://github.com/open-telemetry/opentelemetry-collector) | Telemetry |
| Prometheus | [Prometheus](https://github.com/prometheus/prometheus) | Metrics |
| Grafana | [Grafana](https://github.com/grafana/grafana) | Dashboards |
| Alertmanager | [Alertmanager](https://github.com/prometheus/alertmanager) | Alert routing |
| Loki | [Loki](https://github.com/grafana/loki) | Log aggregation |
| Sigma | [Sigma](https://github.com/SigmaHQ/sigma) | Detection rules |
| MISP | [MISP](https://github.com/MISP/MISP) | Threat intelligence sharing |
| OpenCTI | [OpenCTI](https://github.com/OpenCTI-Platform/opencti) | Threat intelligence; edition check |
| Shuffle | [Shuffle](https://github.com/Shuffle/Shuffle) | SOAR; edition check |
| DFIR-IRIS | [DFIR-IRIS](https://github.com/dfir-iris/iris-web) | Incident case management |
| OpenCanary | [OpenCanary](https://github.com/thinkst/opencanary) | Owned-environment canary |
| Uptime Kuma | [Uptime Kuma](https://github.com/louislam/uptime-kuma) | Uptime monitoring |
| Gatus | [Gatus](https://github.com/TwiN/gatus) | Health checks |

### Standaarden en officiële bronnen

- [NIST incident response](https://csrc.nist.gov/projects/incident-response)
- [MITRE ATT&CK](https://attack.mitre.org/)
- [CISA cybersecurity advisories](https://www.cisa.gov/news-events/cybersecurity-advisories)

---

## 21. Email, communications, domain, support & social engineering security

- [ ] **P21-001** — Business-owned domain and registrar with hardware MFA and recovery controls
- [ ] **P21-002** — DNS change monitoring, registrar lock and certificate issuance monitoring
- [ ] **P21-003** — SPF and DKIM properly configured for every authorized sender
- [ ] **P21-004** — DMARC reporting and staged enforcement after legitimate sender validation
- [ ] **P21-005** — MTA-STS and TLS reporting where applicable
- [ ] **P21-006** — Email routing isolation per tenant and authenticated ingestion
- [ ] **P21-007** — Inbound message size, attachment type, sender and malware controls
- [ ] **P21-008** — Prevent invoice email content from granting authority or bypassing payment policy
- [ ] **P21-009** — Validate sender identity using appropriate cryptographic and business verification signals
- [ ] **P21-010** — Business Email Compromise detection and independent supplier confirmation
- [ ] **P21-011** — Protect email-based invites, recovery and approval notifications from replay
- [ ] **P21-012** — Support staff identity verification and no unauthorized account reset
- [ ] **P21-013** — Support ticket redaction, role access, audit trail and retention
- [ ] **P21-014** — Security awareness training for phishing, vishing, deepfakes and impersonation
- [ ] **P21-015** — Out-of-band confirmation for sensitive changes; use independently verified contact records
- [ ] **P21-016** — Official domain and social-account inventory, impersonation reporting process
- [ ] **P21-017** — Secure marketing tools, CRM, email provider credentials and API scopes
- [ ] **P21-018** — Customer communication templates for security incidents and fraudulent requests
- [ ] **P21-019** — Safe webhook and notification URLs; verify no secrets leak in links or logs

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Rspamd | [Rspamd](https://github.com/rspamd/rspamd) | Mail filtering |
| OpenDKIM | [OpenDKIM](https://github.com/trusteddomainproject/OpenDKIM) | DKIM reference; maintenance review |
| parsedmarc | [parsedmarc](https://github.com/domainaware/parsedmarc) | DMARC report analysis |
| Mailpit | [Mailpit](https://github.com/axllent/mailpit) | Development mail testing |
| ClamAV | [ClamAV](https://github.com/Cisco-Talos/clamav) | Attachment malware detection |

### Standaarden en officiële bronnen

- [DMARC RFC 7489](https://www.rfc-editor.org/rfc/rfc7489)
- [MTA-STS RFC 8461](https://www.rfc-editor.org/rfc/rfc8461)

---

## 22. Personnel, insider risk, physical office & organizational security

- [ ] **P22-001** — Background screening where lawful and relevant, confidentiality and acceptable use policy
- [ ] **P22-002** — Role descriptions, access approval and employment/contractor onboarding controls
- [ ] **P22-003** — Security training and ongoing awareness; simulated exercises only with authorization
- [ ] **P22-004** — Segregation of developer, production operator, security reviewer and payment approver roles
- [ ] **P22-005** — Independent human approvals for privileged changes and sensitive financial actions
- [ ] **P22-006** — Periodic access recertification and separation of duties conflict review
- [ ] **P22-007** — Prompt offboarding, revocation of accounts, tokens, devices and physical access
- [ ] **P22-008** — Insider threat risk assessment with proportionate and lawful monitoring
- [ ] **P22-009** — Whistleblowing/reporting channel and non-retaliation policy
- [ ] **P22-010** — Secure workstation/device inventory and patching, disk encryption and screen lock
- [ ] **P22-011** — BYOD policy or managed dedicated devices, endpoint security and remote revocation
- [ ] **P22-012** — Physical access controls, visitor procedures and secure storage for hardware/keys
- [ ] **P22-013** — Clean desk, confidential document handling, secure disposal and travel security
- [ ] **P22-014** — Third-party contractor access limited by purpose and expiry
- [ ] **P22-015** — Business continuity for founder absence, key-person risk and succession
- [ ] **P22-016** — Emergency access custody outside single-person control
- [ ] **P22-017** — Security policies formally approved, trained, tested and reviewed

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Fleet | [Fleet](https://github.com/fleetdm/fleet) | Device inventory and posture; edition check |
| osquery | [osquery](https://github.com/osquery/osquery) | Endpoint inventory |
| GLPI | [GLPI](https://github.com/glpi-project/glpi) | IT asset/service management |

### Standaarden en officiële bronnen

- [CIS Controls](https://www.cisecurity.org/controls)
- [NIST CSF](https://www.nist.gov/cyberframework)

---

## 23. Advanced security research: confidential computing, privacy proofs & trust networks

- [ ] **P23-001** — Evaluate trusted execution environments with actual threat model and attestation verification
- [ ] **P23-002** — Confidential VM/enclave isolation from host administrators; document side-channel limitations
- [ ] **P23-003** — Remote workload attestation and measured code identity before key release
- [ ] **P23-004** — Independent signing appliance with minimal TCB and protected UI
- [ ] **P23-005** — Separate signing, policy and execution trust domains with authenticated messages
- [ ] **P23-006** — Threshold cryptography and MPC for split custody only if scheme and threat model justify complexity
- [ ] **P23-007** — Threshold signatures vs multiple independent signatures: evaluate interoperability and recovery
- [ ] **P23-008** — Zero-knowledge proofs for selective compliance claims without disclosing raw financial data
- [ ] **P23-009** — Selective disclosure credentials and verifiable presentations where relevant
- [ ] **P23-010** — Private set intersection or secure aggregation for specific privacy-preserving workflows
- [ ] **P23-011** — Homomorphic encryption for narrow justified research workloads; benchmark overhead
- [ ] **P23-012** — Differential privacy for aggregated telemetry where meaningful
- [ ] **P23-013** — Blockchain/anchoring as optional external evidence mechanism, not a substitute for authorization
- [ ] **P23-014** — Distributed witness/notary membership, threshold, freshness, availability and equivocation handling
- [ ] **P23-015** — Independent code transparency and release monitoring by multiple administrators
- [ ] **P23-016** — Verified microkernel or memory-safe firmware research for high-assurance signing device
- [ ] **P23-017** — Research testbed separate from production data and credentials
- [ ] **P23-018** — Publish reproducible research paper, threat model, benchmarks and negative results
- [ ] **P23-019** — Independent review before introducing experimental primitives into money-moving path

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| Confidential Containers | [Confidential Containers](https://github.com/confidential-containers) | Confidential workload ecosystem |
| Trustee | [Trustee](https://github.com/confidential-containers/trustee) | Attestation/key release |
| Enarx | [Enarx](https://github.com/enarx/enarx) | Confidential computing research; maintenance check |
| Open Enclave | [Open Enclave](https://github.com/openenclave/openenclave) | Enclave SDK reference |
| Zcash Foundation FROST | [Zcash Foundation FROST](https://github.com/ZcashFoundation/frost) | Threshold signing research/implementation |
| OpenFHE | [OpenFHE](https://github.com/openfheorg/openfhe-development) | Homomorphic encryption |
| Microsoft SEAL | [Microsoft SEAL](https://github.com/microsoft/SEAL) | Homomorphic encryption alternative |
| Circom | [Circom](https://github.com/iden3/circom) | ZK circuit research |
| Noir | [Noir](https://github.com/noir-lang/noir) | ZK programming research |
| OpenDP | [OpenDP](https://github.com/opendp/opendp) | Differential privacy |

### Standaarden en officiële bronnen

- [Confidential Computing Consortium](https://confidentialcomputing.io/)
- [IETF RATS](https://www.rfc-editor.org/rfc/rfc9334)

---

## 24. Compliance, assurance, legal & regulatory scope

- [ ] **P24-001** — One master control register mapped to applicable frameworks, not duplicate documents for every standard
- [ ] **P24-002** — NIST CSF 2.0: Govern, Identify, Protect, Detect, Respond, Recover
- [ ] **P24-003** — NIST SP 800-53 security/privacy control families where applicable
- [ ] **P24-004** — NIST SP 800-63 digital identity assurance and authentication lifecycle
- [ ] **P24-005** — NIST SP 800-207 Zero Trust architecture
- [ ] **P24-006** — NIST SP 800-218 SSDF secure software development
- [ ] **P24-007** — NIST AI RMF and GenAI risk profile
- [ ] **P24-008** — NIST PQC standards and transition guidance
- [ ] **P24-009** — NIST FIPS 140-3 validated modules only where contractual/regulatory need exists
- [ ] **P24-010** — CIS Controls and relevant OS/cloud benchmarks
- [ ] **P24-011** — OWASP ASVS 5.0, API Security, MASVS if mobile, GenAI and Agentic Security
- [ ] **P24-012** — MITRE ATT&CK and MITRE ATLAS detection coverage
- [ ] **P24-013** — OpenSSF Best Practices and OSPS Baseline; Gold target only if all actual criteria met
- [ ] **P24-014** — SLSA, Sigstore, SPDX, CycloneDX and REUSE scope and evidence
- [ ] **P24-015** — ISO/IEC 27001 ISMS and ISO/IEC 27002 controls
- [ ] **P24-016** — ISO/IEC 27701 privacy information management
- [ ] **P24-017** — ISO 22301 business continuity
- [ ] **P24-018** — ISO/IEC 42001 AI management and ISO/IEC 23894 AI risk guidance
- [ ] **P24-019** — ISO/IEC 27017 cloud controls and ISO/IEC 27018 cloud privacy guidance
- [ ] **P24-020** — ISO/IEC 15408 Common Criteria hardware/software evaluation where relevant
- [ ] **P24-021** — SOC 2 Type I/II independent attestation scope, controls and evidence over time
- [ ] **P24-022** — PCI DSS scope assessment if cardholder data environment or relevant service provider obligations exist
- [ ] **P24-023** — PCI Secure Software / P2PE / PIN requirements only if product scope warrants them
- [ ] **P24-024** — GDPR controller/processor role, lawful basis, records, notices, rights, DPA, DPIA and transfers
- [ ] **P24-025** — EU DORA direct applicability or contractual ICT provider obligations; legal assessment
- [ ] **P24-026** — NIS2 national implementation and scope assessment
- [ ] **P24-027** — EU Cyber Resilience Act applicability, product obligations and vulnerability handling timeline
- [ ] **P24-028** — EU AI Act role and risk classification, AI transparency and governance obligations
- [ ] **P24-029** — PSD2 and applicable national payment services rules; monitor successor legislation without assuming it applies
- [ ] **P24-030** — Determine whether Purser is technical service provider, agent, payment initiator or regulated payment service
- [ ] **P24-031** — Assess if activities trigger custody, money transmission, payment institution, e-money or other licensing
- [ ] **P24-032** — Do not handle customer funds or initiate live payments outside licensed/contracted permission
- [ ] **P24-033** — KYC/AML/sanctions responsibilities allocation with licensed partners
- [ ] **P24-034** — Singapore Payment Services Act licensing scope and exemptions with legal counsel
- [ ] **P24-035** — MAS Technology Risk Management, cyber hygiene, outsourcing and business continuity requirements where applicable
- [ ] **P24-036** — Singapore PDPA privacy obligations and cross-border transfer assessment
- [ ] **P24-037** — US state money transmission, BSA/AML, OFAC and privacy law scope if entering US
- [ ] **P24-038** — UK payment services, FCA and UK GDPR scope if entering UK
- [ ] **P24-039** — Consumer protection, unfair terms, accessibility and complaints rules where applicable
- [ ] **P24-040** — Contractual commitments: SLA, security addendum, audit rights, incident notices, subcontractors and exit
- [ ] **P24-041** — Record actual compliance status: mapped, implemented, tested, assessed, certified or not applicable
- [ ] **P24-042** — Independent penetration testing and remediation/retest documentation
- [ ] **P24-043** — Independent cryptographic review and hardware lab assessment where relevant
- [ ] **P24-044** — External assessor independence, report scope, limitations and date
- [ ] **P24-045** — Maintain trust center with accurate security claims, policies and evidence summaries
- [ ] **P24-046** — Do not market a self-assessment as certification or model review as independent audit

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| OSCAL | [OSCAL](https://github.com/usnistgov/OSCAL) | Compliance controls/evidence formats |
| GovReady-Q | [GovReady-Q](https://github.com/GovReady/govready-q) | Compliance workflow reference; maintenance check |
| OpenControl | [OpenControl](https://github.com/opencontrol) | Compliance as code ecosystem |

### Standaarden en officiële bronnen

- [NIST CSF](https://www.nist.gov/cyberframework)
- [NIST SP 800-53](https://csrc.nist.gov/projects/risk-management/sp800-53-controls)
- [NIST SSDF](https://csrc.nist.gov/projects/ssdf)
- [ISO standards search](https://www.iso.org/standards.html)
- [AICPA SOC](https://www.aicpa-cima.com/resources/landing/system-and-organization-controls-soc-suite-of-services)
- [PCI SSC](https://www.pcisecuritystandards.org/standards/)
- [DORA](https://eur-lex.europa.eu/eli/reg/2022/2554/oj)
- [NIS2](https://eur-lex.europa.eu/eli/dir/2022/2555/oj)
- [Cyber Resilience Act](https://eur-lex.europa.eu/eli/reg/2024/2847/oj)
- [AI Act](https://eur-lex.europa.eu/eli/reg/2024/1689/oj)
- [PSD2](https://eur-lex.europa.eu/eli/dir/2015/2366/oj)
- [MAS operational resilience](https://www.mas.gov.sg/regulation/operational-resilience)
- [MAS](https://www.mas.gov.sg/regulation)
- [Singapore legislation](https://sso.agc.gov.sg/)

---

## 25. Business, commercial operations, customer readiness & partner integration

- [ ] **P25-001** — Register legal entity and verify corporate structure, beneficial ownership and tax obligations
- [ ] **P25-002** — Business bank account, accounting setup, VAT/tax registration and invoicing process
- [ ] **P25-003** — Founder/IP ownership, contributor rights and open-source licence obligations
- [ ] **P25-004** — Trademark/name/domain due diligence and consistent brand ownership
- [ ] **P25-005** — Define product scope and explicit non-goals; distinguish sandbox demo from production offering
- [ ] **P25-006** — Define ideal customer, buyer, use cases, pricing, unit economics and commercial assumptions
- [ ] **P25-007** — Validate demand through customer interviews, design partners and signed pilot agreements
- [ ] **P25-008** — Airwallex commercial relationship, production approval and permitted integration scope
- [ ] **P25-009** — Partner contract and technical integration requirements; confirm platform/on-behalf-of authority
- [ ] **P25-010** — Confirm production endpoints, fees, limits, settlement, webhook and dispute behavior with provider
- [ ] **P25-011** — Supplier, buyer and merchant onboarding and identity responsibilities defined
- [ ] **P25-012** — No customer funds custody without appropriate legal basis and controls
- [ ] **P25-013** — Legal counsel review of terms, DPA, privacy notice, pilot agreement and liability allocation
- [ ] **P25-014** — Customer agreement, SLA/support commitments, security obligations and exit/data export terms
- [ ] **P25-015** — Insurance assessment: cyber, professional indemnity, directors/officers as relevant
- [ ] **P25-016** — Vendor due diligence, subprocessors, service agreements, data processing terms and exit plans
- [ ] **P25-017** — Customer security questionnaire pack, architecture diagrams, controls and evidence register
- [ ] **P25-018** — Public trust center, security contact, status page and accurate claims
- [ ] **P25-019** — Production infrastructure, domain, certificates, WAF, monitoring, secrets and environment separation
- [ ] **P25-020** — Production deployment approval process, release checklist and rollback/reconciliation plan
- [ ] **P25-021** — Real two-person approval, operational key custody and recovery arrangements
- [ ] **P25-022** — Customer onboarding checklist, tenant provisioning, policy setup and training
- [ ] **P25-023** — Customer offboarding, data export, retention, erasure and credential revocation
- [ ] **P25-024** — Role-based customer admin documentation and approval workflow training
- [ ] **P25-025** — Support channels, hours, escalation, incident notices and response commitments
- [ ] **P25-026** — Operational runbooks for payments, stuck transfers, provider outages and reconciliation exceptions
- [ ] **P25-027** — Daily financial reconciliation with accountable reviewer and exception SLA
- [ ] **P25-028** — Customer billing, invoices, taxes, refunds and subscription cancellation handling
- [ ] **P25-029** — Revenue accounting, cashflow forecasting, payment processor fees and reserves
- [ ] **P25-030** — CRM pipeline, lead consent/legitimate interest review, lawful outreach and opt-out process
- [ ] **P25-031** — Website accessibility, privacy/cookie settings, truthful testimonials and marketing claims
- [ ] **P25-032** — Demo data and sandbox clearly marked; prohibit use of sensitive live customer data in demos
- [ ] **P25-033** — Feedback loop, issue triage, product analytics and privacy-safe customer usage metrics
- [ ] **P25-034** — Pilot scope: permitted flows, transaction limits, named approvers, duration, exit and success metrics
- [ ] **P25-035** — Customer acceptance testing, pilot sign-off and rollback plan
- [ ] **P25-036** — Controlled real-money rollout only with provider authorization, appropriate legal clearance and agreed safeguards
- [ ] **P25-037** — Disaster recovery and incident drills before taking contractual production commitments
- [ ] **P25-038** — Internal security ownership and qualified external reviewers/partners
- [ ] **P25-039** — Business continuity for founder unavailability and key-person dependencies
- [ ] **P25-040** — Budget for security review, infrastructure, legal, insurance and support
- [ ] **P25-041** — Roadmap and support lifecycle for appliance hardware, software, SDKs and dependencies
- [ ] **P25-042** — Hardware warranty, product safety, conformity and repair/replacement obligations if sold
- [ ] **P25-043** — Responsible disclosure contact and customer communication for vulnerabilities
- [ ] **P25-044** — Customer retention, renewals, pricing changes and contract termination processes
- [ ] **P25-045** — Independent review of any claimed savings, fraud prevention or production performance
- [ ] **P25-046** — Document stage/career portfolio with public evidence; verify private Anthropic Defense access and avoid NDA breach
- [ ] **P25-047** — Describe personal contributions, AI-assisted development, tradeoffs and actual validated outcomes honestly
- [ ] **P25-048** — Airwallex Singapore internship: demonstrate technical competence, not imply hiring or partnership guarantee

### Open-sourceprojecten en referentie-implementaties

| Project | Repository / bron | Toepassing |
|---|---|---|
| ERPNext | [ERPNext](https://github.com/frappe/erpnext) | Accounting/ERP reference |
| Odoo | [Odoo](https://github.com/odoo/odoo) | ERP community edition; licence/edition check |
| Invoice Ninja | [Invoice Ninja](https://github.com/invoiceninja/invoiceninja) | Invoicing reference; licence/edition check |
| Twenty | [Twenty](https://github.com/twentyhq/twenty) | CRM; edition check |
| Chatwoot | [Chatwoot](https://github.com/chatwoot/chatwoot) | Customer support; edition check |
| Statusnook | [Statusnook](https://github.com/goksan/statusnook) | Status monitoring reference; maintenance check |
| OpenStatus | [OpenStatus](https://github.com/openstatusHQ/openstatus) | Status monitoring; edition check |
| Matomo | [Matomo](https://github.com/matomo-org/matomo) | Analytics; privacy configuration required |

### Standaarden en officiële bronnen

- [Airwallex](https://www.airwallex.com/docs)
- [Netherlands business portal](https://business.gov.nl/)
- [Singapore ACRA](https://www.acra.gov.sg/)
- [Singapore MAS](https://www.mas.gov.sg/)

---

## 26. Acceptance evidence and business go/no-go conditions (no priority ranking)

- [ ] **P26-001** — Every applicable control has owner, scope, implementation reference, test evidence, reviewer and residual risk
- [ ] **P26-002** — Every non-applicable control has documented rationale; alternative tools are not duplicate obligations
- [ ] **P26-003** — Every public claim is scoped to the exact release, environment and evidence date
- [ ] **P26-004** — Security review covers actual current release and high-risk deployment configuration
- [ ] **P26-005** — Critical unresolved risks are fixed or explicitly treated with qualified independent acceptance before launch
- [ ] **P26-006** — Hardware trust claims demonstrated on physical target hardware, not only emulator
- [ ] **P26-007** — OS boot, attestation, update, anti-rollback and recovery tests reproduced independently
- [ ] **P26-008** — Hybrid authorization tested end to end including loss, recovery, downgrade and real-device interaction
- [ ] **P26-009** — Actual payment execution credentials isolated and inaccessible to AI/MCP/public demo
- [ ] **P26-010** — Independent reviewer can verify signed transaction terms and provider record
- [ ] **P26-011** — Cross-tenant authorization tests pass on real deployment configuration
- [ ] **P26-012** — Two genuine human approvers tested when dual control is promised
- [ ] **P26-013** — Restore and retry tests demonstrate no duplicate financial side effect under documented assumptions
- [ ] **P26-014** — Production secrets, WAF, monitoring, audit export and recovery controls verified live without exposing secrets
- [ ] **P26-015** — Independent external security assessment completed with scope and retest evidence suitable to risk
- [ ] **P26-016** — Payment partner confirms production permission and commercial/technical integration terms
- [ ] **P26-017** — Legal counsel resolves applicable licensing, privacy, contractual and regulatory obligations
- [ ] **P26-018** — Signed customer pilot agreement and defined permitted money flows and limits
- [ ] **P26-019** — Production operational support, incident response, daily reconciliation and emergency stop available
- [ ] **P26-020** — Customer data export/deletion and recovery procedures tested
- [ ] **P26-021** — Controlled pilot acceptance criteria satisfied before broad production rollout
- [ ] **P26-022** — No claim of quantum-proof, unhackable, certified or fully compliant without specific support
- [ ] **P26-023** — Continuous vulnerability management, patching, incident readiness and evidence refresh after launch

---

## Geconsolideerde open-source-index

Projecten kunnen alternatieven zijn of alleen als onderzoek/referentie dienen. Sommige hebben commerciële edities of afwijkende licenties; controleer de specifieke versie. Een GitHub-organisatielink verwijst naar een ecosysteem met meerdere repositories.

| Project | Link |
|---|---|
| actionlint | [actionlint](https://github.com/rhysd/actionlint) |
| ACVP | [ACVP](https://github.com/usnistgov/ACVP) |
| AFL++ | [AFL++](https://github.com/AFLplusplus/AFLplusplus) |
| age | [age](https://github.com/FiloSottile/age) |
| Ajv | [Ajv](https://github.com/ajv-validator/ajv) |
| Alertmanager | [Alertmanager](https://github.com/prometheus/alertmanager) |
| Alloy | [Alloy](https://github.com/AlloyTools/org.alloytools.alloy) |
| Allstar | [Allstar](https://github.com/ossf/allstar) |
| Ansible | [Ansible](https://github.com/ansible/ansible) |
| Apache Fineract | [Apache Fineract](https://github.com/apache/fineract) |
| Apalache | [Apalache](https://github.com/apalache-mc/apalache) |
| AppArmor | [AppArmor](https://gitlab.com/apparmor/apparmor) |
| Atheris | [Atheris](https://github.com/google/atheris) |
| audit-userspace | [audit-userspace](https://github.com/linux-audit/audit-userspace) |
| Authentik | [Authentik](https://github.com/goauthentik/authentik) |
| axe-core | [axe-core](https://github.com/dequelabs/axe-core) |
| bootc | [bootc](https://github.com/containers/bootc) |
| BorgBackup | [BorgBackup](https://github.com/borgbackup/borg) |
| BoringSSL | [BoringSSL](https://github.com/google/boringssl) |
| Botan | [Botan](https://github.com/randombit/botan) |
| bubblewrap | [bubblewrap](https://github.com/containers/bubblewrap) |
| Buildroot | [Buildroot](https://github.com/buildroot/buildroot) |
| Caddy | [Caddy](https://github.com/caddyserver/caddy) |
| cargo-fuzz | [cargo-fuzz](https://github.com/rust-fuzz/cargo-fuzz) |
| CBMC | [CBMC](https://github.com/diffblue/cbmc) |
| Cedar | [Cedar](https://github.com/cedar-policy/cedar) |
| cert-manager | [cert-manager](https://github.com/cert-manager/cert-manager) |
| Chaos Mesh | [Chaos Mesh](https://github.com/chaos-mesh/chaos-mesh) |
| Chatwoot | [Chatwoot](https://github.com/chatwoot/chatwoot) |
| Checkov | [Checkov](https://github.com/bridgecrewio/checkov) |
| CHIPSEC | [CHIPSEC](https://github.com/chipsec/chipsec) |
| Cilium | [Cilium](https://github.com/cilium/cilium) |
| CIRCL | [CIRCL](https://github.com/cloudflare/circl) |
| Circom | [Circom](https://github.com/iden3/circom) |
| ClamAV | [ClamAV](https://github.com/Cisco-Talos/clamav) |
| Cloud Custodian | [Cloud Custodian](https://github.com/cloud-custodian/cloud-custodian) |
| CodeQL | [CodeQL](https://github.com/github/codeql) |
| ComplianceAsCode | [ComplianceAsCode](https://github.com/ComplianceAsCode/content) |
| Confidential Containers | [Confidential Containers](https://github.com/confidential-containers) |
| Coraza | [Coraza](https://github.com/corazawaf/coraza) |
| coreboot | [coreboot](https://github.com/coreboot/coreboot) |
| CoreDNS | [CoreDNS](https://github.com/coredns/coredns) |
| Cosign | [Cosign](https://github.com/sigstore/cosign) |
| cryptsetup | [cryptsetup](https://gitlab.com/cryptsetup/cryptsetup) |
| CycloneDX | [CycloneDX](https://github.com/CycloneDX) |
| Dafny | [Dafny](https://github.com/dafny-lang/dafny) |
| Dangerzone | [Dangerzone](https://github.com/freedomofpress/dangerzone) |
| decimal.js | [decimal.js](https://github.com/MikeMcl/decimal.js) |
| Dependabot Core | [Dependabot Core](https://github.com/dependabot/dependabot-core) |
| Dex | [Dex](https://github.com/dexidp/dex) |
| DFIR-IRIS | [DFIR-IRIS](https://github.com/dfir-iris/iris-web) |
| Dinero.js | [Dinero.js](https://github.com/dinerojs/dinero.js) |
| DOMPurify | [DOMPurify](https://github.com/cure53/DOMPurify) |
| EDK II | [EDK II](https://github.com/tianocore/edk2) |
| EJBCA Community | [EJBCA Community](https://github.com/Keyfactor/ejbca-ce) |
| Enarx | [Enarx](https://github.com/enarx/enarx) |
| Envoy | [Envoy](https://github.com/envoyproxy/envoy) |
| ERPNext | [ERPNext](https://github.com/frappe/erpnext) |
| External Secrets Operator | [External Secrets Operator](https://github.com/external-secrets/external-secrets) |
| F* | [F*](https://github.com/FStarLang/FStar) |
| Falco | [Falco](https://github.com/falcosecurity/falco) |
| fast-check | [fast-check](https://github.com/dubzzz/fast-check) |
| Fedora CoreOS | [Fedora CoreOS](https://github.com/coreos/fedora-coreos-config) |
| Firecracker | [Firecracker](https://github.com/firecracker-microvm/firecracker) |
| Fleet | [Fleet](https://github.com/fleetdm/fleet) |
| Formance Ledger | [Formance Ledger](https://github.com/formancehq/ledger) |
| Frama-C | [Frama-C](https://git.frama-c.com/pub/frama-c) |
| fwupd | [fwupd](https://github.com/fwupd/fwupd) |
| garak | [garak](https://github.com/NVIDIA/garak) |
| Gatekeeper | [Gatekeeper](https://github.com/open-policy-agent/gatekeeper) |
| Gatus | [Gatus](https://github.com/TwiN/gatus) |
| Giskard | [Giskard](https://github.com/Giskard-AI/giskard) |
| GitHub CLI | [GitHub CLI](https://github.com/cli/cli) |
| Gitleaks | [Gitleaks](https://github.com/gitleaks/gitleaks) |
| gittuf | [gittuf](https://github.com/gittuf/gittuf) |
| GLPI | [GLPI](https://github.com/glpi-project/glpi) |
| GovReady-Q | [GovReady-Q](https://github.com/GovReady/govready-q) |
| Grafana | [Grafana](https://github.com/grafana/grafana) |
| GrapheneOS | [GrapheneOS](https://github.com/GrapheneOS) |
| Grype | [Grype](https://github.com/anchore/grype) |
| GUAC | [GUAC](https://github.com/guacsec/guac) |
| GuardDog | [GuardDog](https://github.com/DataDog/guarddog) |
| Guardrails AI | [Guardrails AI](https://github.com/guardrails-ai/guardrails) |
| gVisor | [gVisor](https://github.com/google/gvisor) |
| HACL* | [HACL*](https://github.com/hacl-star/hacl-star) |
| HAProxy | [HAProxy](https://github.com/haproxy/haproxy) |
| Harden-Runner | [Harden-Runner](https://github.com/step-security/harden-runner) |
| heads | [heads](https://github.com/linuxboot/heads) |
| Headscale | [Headscale](https://github.com/juanfont/headscale) |
| Honggfuzz | [Honggfuzz](https://github.com/google/honggfuzz) |
| Hypothesis | [Hypothesis](https://github.com/HypothesisWorks/hypothesis) |
| immudb | [immudb](https://github.com/codenotary/immudb) |
| in-toto | [in-toto](https://github.com/in-toto/in-toto) |
| Infisical | [Infisical](https://github.com/Infisical/infisical) |
| Inspect AI | [Inspect AI](https://github.com/UKGovernmentBEIS/inspect_ai) |
| Invoice Ninja | [Invoice Ninja](https://github.com/invoiceninja/invoiceninja) |
| Jazzer | [Jazzer](https://github.com/CodeIntelligenceTesting/jazzer) |
| Jazzer.js | [Jazzer.js](https://github.com/CodeIntelligenceTesting/jazzer.js) |
| k6 | [k6](https://github.com/grafana/k6) |
| Kani | [Kani](https://github.com/model-checking/kani) |
| Kanidm | [Kanidm](https://github.com/kanidm/kanidm) |
| Kata Containers | [Kata Containers](https://github.com/kata-containers/kata-containers) |
| Keycloak | [Keycloak](https://github.com/keycloak/keycloak) |
| Keylime | [Keylime](https://github.com/keylime/keylime) |
| KICS | [KICS](https://github.com/Checkmarx/kics) |
| Kopia | [Kopia](https://github.com/kopia/kopia) |
| Kube-bench | [Kube-bench](https://github.com/aquasecurity/kube-bench) |
| Kyverno | [Kyverno](https://github.com/kyverno/kyverno) |
| Lean | [Lean](https://github.com/leanprover/lean4) |
| libfido2 | [libfido2](https://github.com/Yubico/libfido2) |
| libseccomp | [libseccomp](https://github.com/seccomp/libseccomp) |
| libsodium | [libsodium](https://github.com/jedisct1/libsodium) |
| Linux kernel | [Linux kernel](https://github.com/torvalds/linux) |
| Litestream | [Litestream](https://github.com/benbjohnson/litestream) |
| Llama Guard | [Llama Guard](https://github.com/meta-llama/llama-models) |
| Locust | [Locust](https://github.com/locustio/locust) |
| Loki | [Loki](https://github.com/grafana/loki) |
| Lynis | [Lynis](https://github.com/CISOfy/lynis) |
| Mailpit | [Mailpit](https://github.com/axllent/mailpit) |
| Matomo | [Matomo](https://github.com/matomo-org/matomo) |
| Mbed TLS | [Mbed TLS](https://github.com/Mbed-TLS/mbedtls) |
| MCP Inspector | [MCP Inspector](https://github.com/modelcontextprotocol/inspector) |
| MCP TypeScript SDK | [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) |
| MCUboot | [MCUboot](https://github.com/mcu-tools/mcuboot) |
| Microsoft Presidio | [Microsoft Presidio](https://github.com/microsoft/presidio) |
| Microsoft SEAL | [Microsoft SEAL](https://github.com/microsoft/SEAL) |
| MISP | [MISP](https://github.com/MISP/MISP) |
| MITRE CALDERA | [MITRE CALDERA](https://github.com/mitre/caldera) |
| mkosi | [mkosi](https://github.com/systemd/mkosi) |
| Mojaloop | [Mojaloop](https://github.com/mojaloop) |
| NeMo Guardrails | [NeMo Guardrails](https://github.com/NVIDIA/NeMo-Guardrails) |
| Nixpkgs | [Nixpkgs](https://github.com/NixOS/nixpkgs) |
| Noble curves | [Noble curves](https://github.com/paulmillr/noble-curves) |
| Noble hashes | [Noble hashes](https://github.com/paulmillr/noble-hashes) |
| Noble post-quantum | [Noble post-quantum](https://github.com/paulmillr/noble-post-quantum) |
| Noir | [Noir](https://github.com/noir-lang/noir) |
| oasdiff | [oasdiff](https://github.com/oasdiff/oasdiff) |
| Odoo | [Odoo](https://github.com/odoo/odoo) |
| OP-TEE | [OP-TEE](https://github.com/OP-TEE/optee_os) |
| OPA | [OPA](https://github.com/open-policy-agent/opa) |
| Open Enclave | [Open Enclave](https://github.com/openenclave/openenclave) |
| Open Quantum Safe liboqs | [Open Quantum Safe liboqs](https://github.com/open-quantum-safe/liboqs) |
| OpenBao | [OpenBao](https://github.com/openbao/openbao) |
| OpenCanary | [OpenCanary](https://github.com/thinkst/opencanary) |
| OpenControl | [OpenControl](https://github.com/opencontrol) |
| OpenCTI | [OpenCTI](https://github.com/OpenCTI-Platform/opencti) |
| OpenDKIM | [OpenDKIM](https://github.com/trusteddomainproject/OpenDKIM) |
| OpenDLP | [OpenDLP](https://github.com/ezarko/opendlp) |
| OpenDP | [OpenDP](https://github.com/opendp/opendp) |
| OpenFGA | [OpenFGA](https://github.com/openfga/openfga) |
| OpenFHE | [OpenFHE](https://github.com/openfheorg/openfhe-development) |
| OpenLineage | [OpenLineage](https://github.com/OpenLineage/OpenLineage) |
| OpenMetadata | [OpenMetadata](https://github.com/open-metadata/OpenMetadata) |
| OpenSanctions | [OpenSanctions](https://github.com/opensanctions/opensanctions) |
| OpenSC | [OpenSC](https://github.com/OpenSC/OpenSC) |
| OpenSCAP | [OpenSCAP](https://github.com/OpenSCAP/openscap) |
| OpenSearch | [OpenSearch](https://github.com/opensearch-project/OpenSearch) |
| OpenSK | [OpenSK](https://github.com/google/OpenSK) |
| OpenSSF Best Practices | [OpenSSF Best Practices](https://github.com/coreinfrastructure/best-practices-badge) |
| OpenSSF Gemara | [OpenSSF Gemara](https://github.com/ossf/gemara) |
| OpenSSF OSPS Baseline | [OpenSSF OSPS Baseline](https://github.com/ossf/security-baseline) |
| OpenSSF Scorecard | [OpenSSF Scorecard](https://github.com/ossf/scorecard) |
| OpenSSH portable | [OpenSSH portable](https://github.com/openssh/openssh-portable) |
| OpenSSL | [OpenSSL](https://github.com/openssl/openssl) |
| OpenStatus | [OpenStatus](https://github.com/openstatusHQ/openstatus) |
| OpenTelemetry | [OpenTelemetry](https://github.com/open-telemetry/opentelemetry-collector) |
| OpenTimestamps | [OpenTimestamps](https://github.com/opentimestamps) |
| OpenTitan | [OpenTitan](https://github.com/lowRISC/opentitan) |
| OpenTofu | [OpenTofu](https://github.com/opentofu/opentofu) |
| OpenVEX | [OpenVEX](https://github.com/openvex) |
| OpenZiti | [OpenZiti](https://github.com/openziti/ziti) |
| OQS Provider | [OQS Provider](https://github.com/open-quantum-safe/oqs-provider) |
| Ory Hydra | [Ory Hydra](https://github.com/ory/hydra) |
| OSCAL | [OSCAL](https://github.com/usnistgov/OSCAL) |
| osquery | [osquery](https://github.com/osquery/osquery) |
| OSS-Fuzz | [OSS-Fuzz](https://github.com/google/oss-fuzz) |
| OSTree | [OSTree](https://github.com/ostreedev/ostree) |
| OSV Scanner | [OSV Scanner](https://github.com/google/osv-scanner) |
| OWASP CRS | [OWASP CRS](https://github.com/coreruleset/coreruleset) |
| OWASP Java Encoder | [OWASP Java Encoder](https://github.com/OWASP/owasp-java-encoder) |
| OWASP Threat Dragon | [OWASP Threat Dragon](https://github.com/OWASP/threat-dragon) |
| parsedmarc | [parsedmarc](https://github.com/domainaware/parsedmarc) |
| pgBackRest | [pgBackRest](https://github.com/pgbackrest/pgbackrest) |
| Playwright | [Playwright](https://github.com/microsoft/playwright) |
| PQClean | [PQClean](https://github.com/PQClean/PQClean) |
| pqm4 | [pqm4](https://github.com/mupq/pqm4) |
| Prometheus | [Prometheus](https://github.com/prometheus/prometheus) |
| Promptfoo | [Promptfoo](https://github.com/promptfoo/promptfoo) |
| ProVerif | [ProVerif](https://bblanche.gitlabpages.inria.fr/proverif/) |
| Prowler | [Prowler](https://github.com/prowler-cloud/prowler) |
| PyRIT | [PyRIT](https://github.com/Azure/PyRIT) |
| Qubes OS | [Qubes OS](https://github.com/QubesOS) |
| RAUC | [RAUC](https://github.com/rauc/rauc) |
| Rekor | [Rekor](https://github.com/sigstore/rekor) |
| Renovate | [Renovate](https://github.com/renovatebot/renovate) |
| Reproducible Builds | [Reproducible Builds](https://reproducible-builds.org/) |
| Restate | [Restate](https://github.com/restatedev/restate) |
| restic | [restic](https://github.com/restic/restic) |
| RESTler | [RESTler](https://github.com/microsoft/restler-fuzzer) |
| REUSE | [REUSE](https://github.com/fsfe/reuse-tool) |
| Rocq | [Rocq](https://github.com/rocq-prover/rocq) |
| Rosenpass | [Rosenpass](https://github.com/rosenpass/rosenpass) |
| Rspamd | [Rspamd](https://github.com/rspamd/rspamd) |
| RustCrypto | [RustCrypto](https://github.com/RustCrypto) |
| RustCrypto KEMs | [RustCrypto KEMs](https://github.com/RustCrypto/KEMs) |
| RustCrypto signatures | [RustCrypto signatures](https://github.com/RustCrypto/signatures) |
| Schemathesis | [Schemathesis](https://github.com/schemathesis/schemathesis) |
| ScoutSuite | [ScoutSuite](https://github.com/nccgroup/ScoutSuite) |
| Security Onion | [Security Onion](https://github.com/Security-Onion-Solutions/securityonion) |
| seL4 | [seL4](https://github.com/seL4/seL4) |
| SELinux | [SELinux](https://github.com/SELinuxProject/selinux) |
| Semgrep | [Semgrep](https://github.com/semgrep/semgrep) |
| Shuffle | [Shuffle](https://github.com/Shuffle/Shuffle) |
| Sigma | [Sigma](https://github.com/SigmaHQ/sigma) |
| Sigsum | [Sigsum](https://github.com/sigsum) |
| SimpleWebAuthn | [SimpleWebAuthn](https://github.com/MasterKale/SimpleWebAuthn) |
| SLSA | [SLSA](https://github.com/slsa-framework/slsa) |
| SLSA GitHub generator | [SLSA GitHub generator](https://github.com/slsa-framework/slsa-github-generator) |
| SLSA verifier | [SLSA verifier](https://github.com/slsa-framework/slsa-verifier) |
| SoftHSM | [SoftHSM](https://github.com/opendnssec/SoftHSMv2) |
| SoloKeys | [SoloKeys](https://github.com/solokeys/solo) |
| SOPS | [SOPS](https://github.com/getsops/sops) |
| SPDX | [SPDX](https://github.com/spdx) |
| Spectral | [Spectral](https://github.com/stoplightio/spectral) |
| SpiceDB | [SpiceDB](https://github.com/authzed/spicedb) |
| SPIRE | [SPIRE](https://github.com/spiffe/spire) |
| Statusnook | [Statusnook](https://github.com/goksan/statusnook) |
| step-ca | [step-ca](https://github.com/smallstep/certificates) |
| StrykerJS | [StrykerJS](https://github.com/stryker-mutator/stryker-js) |
| Suricata | [Suricata](https://github.com/OISF/suricata) |
| swtpm | [swtpm](https://github.com/stefanberger/swtpm) |
| SWUpdate | [SWUpdate](https://github.com/sbabic/swupdate) |
| Syft | [Syft](https://github.com/anchore/syft) |
| systemd | [systemd](https://github.com/systemd/systemd) |
| Tamarin | [Tamarin](https://github.com/tamarin-prover/tamarin-prover) |
| Temporal | [Temporal](https://github.com/temporalio/temporal) |
| Tessera | [Tessera](https://github.com/transparency-dev/tessera) |
| Testcontainers | [Testcontainers](https://github.com/testcontainers) |
| Tetragon | [Tetragon](https://github.com/cilium/tetragon) |
| Threagile | [Threagile](https://github.com/Threagile/threagile) |
| TigerBeetle | [TigerBeetle](https://github.com/tigerbeetle/tigerbeetle) |
| TLA+ | [TLA+](https://github.com/tlaplus/tlaplus) |
| Toxiproxy | [Toxiproxy](https://github.com/Shopify/toxiproxy) |
| TPM2 PKCS11 | [TPM2 PKCS11](https://github.com/tpm2-software/tpm2-pkcs11) |
| TPM2 tools | [TPM2 tools](https://github.com/tpm2-software/tpm2-tools) |
| TPM2 TSS | [TPM2 TSS](https://github.com/tpm2-software/tpm2-tss) |
| TrenchBoot | [TrenchBoot](https://github.com/TrenchBoot) |
| Trillian | [Trillian](https://github.com/google/trillian) |
| Trivy | [Trivy](https://github.com/aquasecurity/trivy) |
| TruffleHog | [TruffleHog](https://github.com/trufflesecurity/trufflehog) |
| Trusted Firmware-M | [Trusted Firmware-M](https://github.com/TrustedFirmware-M/trusted-firmware-m) |
| Trustee | [Trustee](https://github.com/confidential-containers/trustee) |
| TUF | [TUF](https://github.com/theupdateframework/python-tuf) |
| Twenty | [Twenty](https://github.com/twentyhq/twenty) |
| Unbound | [Unbound](https://github.com/NLnetLabs/unbound) |
| Uptane | [Uptane](https://github.com/uptane) |
| Uptime Kuma | [Uptime Kuma](https://github.com/louislam/uptime-kuma) |
| USBGuard | [USBGuard](https://github.com/USBGuard/usbguard) |
| Velero | [Velero](https://github.com/vmware-tanzu/velero) |
| Velociraptor | [Velociraptor](https://github.com/Velocidex/velociraptor) |
| Veraison | [Veraison](https://github.com/veraison) |
| Vitest | [Vitest](https://github.com/vitest-dev/vitest) |
| Wazuh | [Wazuh](https://github.com/wazuh/wazuh) |
| WebAuthn Rust | [WebAuthn Rust](https://github.com/kanidm/webauthn-rs) |
| WireGuard | [WireGuard](https://github.com/WireGuard) |
| Wycheproof | [Wycheproof](https://github.com/C2SP/wycheproof) |
| Yocto/OpenEmbedded | [Yocto/OpenEmbedded](https://github.com/openembedded/openembedded-core) |
| Yubico python-fido2 | [Yubico python-fido2](https://github.com/Yubico/python-fido2) |
| Z3 | [Z3](https://github.com/Z3Prover/z3) |
| ZAP | [ZAP](https://github.com/zaproxy/zaproxy) |
| Zcash Foundation FROST | [Zcash Foundation FROST](https://github.com/ZcashFoundation/frost) |
| Zeek | [Zeek](https://github.com/zeek/zeek) |
| zizmor | [zizmor](https://github.com/zizmorcore/zizmor) |
| Zod | [Zod](https://github.com/colinhacks/zod) |

## Geconsolideerde standaarden en officiële referenties

- [AI Act](https://eur-lex.europa.eu/eli/reg/2024/1689/oj)
- [AICPA SOC](https://www.aicpa-cima.com/resources/landing/system-and-organization-controls-soc-suite-of-services)
- [Airwallex](https://www.airwallex.com/docs)
- [CIS Benchmarks](https://www.cisecurity.org/cis-benchmarks)
- [CIS Controls](https://www.cisecurity.org/controls)
- [CISA cybersecurity advisories](https://www.cisa.gov/news-events/cybersecurity-advisories)
- [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)
- [Cloudflare documentation](https://developers.cloudflare.com/)
- [Cloudflare Workers security docs](https://developers.cloudflare.com/workers/)
- [Confidential Computing Consortium](https://confidentialcomputing.io/)
- [Cyber Resilience Act](https://eur-lex.europa.eu/eli/reg/2024/2847/oj)
- [CycloneDX](https://cyclonedx.org/)
- [Dafny](https://dafny.org/)
- [DMARC RFC 7489](https://www.rfc-editor.org/rfc/rfc7489)
- [DORA](https://eur-lex.europa.eu/eli/reg/2022/2554/oj)
- [DPoP RFC 9449](https://www.rfc-editor.org/rfc/rfc9449)
- [EDPB](https://www.edpb.europa.eu/)
- [European Payments Council](https://www.europeanpaymentscouncil.eu/)
- [FIDO Metadata Service](https://fidoalliance.org/metadata/)
- [FIDO specifications](https://fidoalliance.org/specifications-overview/)
- [FIPS 140-3 CMVP](https://csrc.nist.gov/projects/cryptographic-module-validation-program)
- [FIPS 203 ML-KEM](https://csrc.nist.gov/pubs/fips/203/final)
- [FIPS 204 ML-DSA](https://csrc.nist.gov/pubs/fips/204/final)
- [FIPS 205 SLH-DSA](https://csrc.nist.gov/pubs/fips/205/final)
- [FIRST EPSS](https://www.first.org/epss/)
- [GDPR official text](https://eur-lex.europa.eu/eli/reg/2016/679/oj)
- [GitHub security documentation](https://docs.github.com/en/code-security)
- [IETF PQUIP](https://datatracker.ietf.org/wg/pquip/about/)
- [IETF RATS](https://www.rfc-editor.org/rfc/rfc9334)
- [ISO 20022](https://www.iso20022.org/)
- [ISO standards search](https://www.iso.org/standards.html)
- [LINDDUN](https://linddun.org/)
- [Linux kernel security](https://docs.kernel.org/security/)
- [MAS](https://www.mas.gov.sg/regulation)
- [MAS operational resilience](https://www.mas.gov.sg/regulation/operational-resilience)
- [MCP specification](https://modelcontextprotocol.io/specification/)
- [MITRE ATLAS](https://atlas.mitre.org/)
- [MITRE ATT&CK](https://attack.mitre.org/)
- [MTA-STS RFC 8461](https://www.rfc-editor.org/rfc/rfc8461)
- [Netherlands business portal](https://business.gov.nl/)
- [NIS2](https://eur-lex.europa.eu/eli/dir/2022/2555/oj)
- [NIST AI RMF](https://www.nist.gov/itl/ai-risk-management-framework)
- [NIST cryptographic standards](https://csrc.nist.gov/projects/cryptographic-standards-and-guidelines)
- [NIST CSF](https://www.nist.gov/cyberframework)
- [NIST digital identity](https://pages.nist.gov/800-63-4/)
- [NIST incident response](https://csrc.nist.gov/projects/incident-response)
- [NIST IR 8547 transition](https://csrc.nist.gov/pubs/ir/8547/final)
- [NIST PQC](https://csrc.nist.gov/projects/post-quantum-cryptography)
- [NIST SP 800-193 firmware resiliency](https://csrc.nist.gov/pubs/sp/800/193/final)
- [NIST SP 800-208 stateful hash-based signatures](https://csrc.nist.gov/pubs/sp/800/208/final)
- [NIST SP 800-227 KEM recommendations](https://csrc.nist.gov/pubs/sp/800/227/final)
- [NIST SP 800-53](https://csrc.nist.gov/projects/risk-management/sp800-53-controls)
- [NIST SP 800-57](https://csrc.nist.gov/projects/key-management)
- [NIST SSDF](https://csrc.nist.gov/projects/ssdf)
- [NIST Zero Trust SP 800-207](https://csrc.nist.gov/pubs/sp/800/207/final)
- [OAuth security BCP RFC 9700](https://www.rfc-editor.org/rfc/rfc9700)
- [OpenSSF Baseline](https://baseline.openssf.org/)
- [OpenSSF Best Practices](https://www.bestpractices.dev/)
- [OWASP agentic application risks](https://genai.owasp.org/2025/12/09/owasp-genai-security-project-releases-top-10-risks-and-mitigations-for-agentic-ai-security/)
- [OWASP API Security](https://owasp.org/www-project-api-security/)
- [OWASP ASVS](https://asvs.owasp.org/)
- [OWASP Cheat Sheets](https://cheatsheetseries.owasp.org/)
- [OWASP GenAI](https://genai.owasp.org/)
- [OWASP MASVS](https://mas.owasp.org/)
- [OWASP Testing Guide](https://owasp.org/www-project-web-security-testing-guide/)
- [OWASP Top 10](https://owasp.org/www-project-top-ten/)
- [PCI SSC](https://www.pcisecuritystandards.org/standards/)
- [PSD2](https://eur-lex.europa.eu/eli/dir/2015/2366/oj)
- [RFC 3161](https://www.rfc-editor.org/rfc/rfc3161)
- [RFC 8785 JSON Canonicalization](https://www.rfc-editor.org/rfc/rfc8785)
- [RFC 8949 CBOR](https://www.rfc-editor.org/rfc/rfc8949)
- [RFC 9052 COSE](https://www.rfc-editor.org/rfc/rfc9052)
- [Sigstore](https://www.sigstore.dev/)
- [Singapore ACRA](https://www.acra.gov.sg/)
- [Singapore legislation](https://sso.agc.gov.sg/)
- [Singapore MAS](https://www.mas.gov.sg/)
- [Singapore PDPC](https://www.pdpc.gov.sg/)
- [SLSA](https://slsa.dev/)
- [SPDX](https://spdx.dev/)
- [SPIFFE](https://spiffe.io/)
- [Systemd sandboxing](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)
- [TCG TPM](https://trustedcomputinggroup.org/resource/tpm-library-specification/)
- [The Update Framework](https://theupdateframework.io/)
- [TLA+](https://lamport.azurewebsites.net/tla/tla.html)
- [TLS 1.3 RFC 8446](https://www.rfc-editor.org/rfc/rfc8446)
- [Transparency.dev](https://transparency.dev/)
- [UEFI specifications](https://uefi.org/specifications)
- [UK NCSC PQ migration](https://www.ncsc.gov.uk/paper/next-steps-in-preparing-for-post-quantum-cryptography)
- [Uptane standard](https://uptane.org/)
- [Visa Intelligent Commerce](https://developer.visa.com/)
- [W3C WebAuthn](https://www.w3.org/TR/webauthn-3/)

## Hoe sterk staat Purser na voltooiing?

Als de toepasselijke maatregelen daadwerkelijk zijn geïmplementeerd, geïntegreerd, getest op de echte hardware en productieomgeving, operationeel onderhouden en onafhankelijk beoordeeld, ontstaat een zeer brede high-assurance architectuur voor financiële AI-agenten. De combinatie van deterministische betaalcontrole, hardware-backed authorization, post-quantum migration, formele verificatie en supply-chain assurance is onderscheidend. De omvang van deze checklist is geen beveiligingsscore en levert geen garantie op dat alle kwetsbaarheden zijn opgelost.

Business-ready betekent niet dat iedere experimentele optie of alternatieve tool is geïnstalleerd. Het betekent dat relevante risico’s aantoonbaar worden beheerst, partner- en wettelijke toestemming geregeld is, de operationele processen werken en een klant verantwoord kan worden bediend. Een gecontroleerde pilot, beperkte productie en brede enterprise-uitrol hebben verschillende assurance-eisen. De laatste sectie bevat de voorwaarden om dit te onderbouwen.

Geen actief onderzoek op externe systemen zonder toestemming. Test in eigen, geïsoleerde omgevingen en behandel AI-bevindingen als hypotheses totdat ze reproduceerbaar en menselijk beoordeeld zijn.
