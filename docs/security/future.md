<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The future of Purser Security: research and plan

**Where Purser's security stands on 4 December 2026, what the standards, the hardware, the attackers and the regulators will do next, and a ranked plan for the next 36 months. A plan, not a promise: every estimate is marked as one.**

[![Status: plan, not built](https://img.shields.io/badge/status-plan_%C2%B7_not_built-007f78?style=flat-square&labelColor=0b1c2c)](#roadmap)&nbsp;[![Sources: opened 4 Dec 2026](https://img.shields.io/badge/sources-opened_4_Dec_2026-007f78?style=flat-square&labelColor=0b1c2c)](#sources-opened-on-4-december-2026)&nbsp;[![Not a certificate: no auditor has tested these controls](https://img.shields.io/badge/certificate-none-46596a?style=flat-square&labelColor=0b1c2c)](../controls.md#not-in-place-summary)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](../../README.md#built-with)

[Summary](#executive-summary) · [Where Purser stands](#where-purser-stands) · [The ten open gaps](#the-ten-most-important-open-gaps) · [Research](#research-by-topic) · [Threats 2027–2030](#threats-20272030) · [Roadmap](#roadmap) · [What we will not do](#what-we-will-not-do-and-why) · [Signals to watch](#signals-to-watch) · [Sources](#sources-opened-on-4-december-2026)

</div>

*Written 4 December 2026 for the founder, and to be shown to partners and investors. Every outside fact below comes
from a source opened on 4 December 2026, listed at the end with its own date and cited by its key, like [cirg]. Every
fact about Purser comes from a committed document or record, linked where it sits. Effort figures are **estimates**
by the author of this page, for one engineer unless said otherwise; nobody has priced them. Test money only: the
Airwallex sandbox and the Alta (formerly Metal) testnet.*

## Executive summary

**Design is ahead of operation, and the operation is ahead of independent proof.** Purser has built a broad set
of cryptographic controls: hybrid Ed25519 + ML-DSA signatures on its audit record,
post-quantum TLS key exchange on both workers.dev hosts and to every partner, a three-family anchor seal, a Cryptography
Bill of Materials with one switch that turns any scheme off, approval notaries, key transparency, code transparency
and a STARK proof per payment. Most of it is **built and tested, not switched on**: Purser Sentinel scored the
layers it tracks **design 83, operation 43** on 4 December 2026 (a record on the unmerged `sentinel-upgrade` branch),
and **0 of 42** controls have been checked by anyone outside the project ([controls.md](../controls.md)).

**The biggest risks are not quantum.** In ranked order they are: a deployment that holds the bank key can still pay
without the notaries; on an iPhone the served page, not the browser, chooses what the CFO reads before Face ID; most
defences are not live; nobody independent has tested any of it; and the business email compromise (BEC) path, the
crime that cost US businesses **$3,046,598,558** in reported losses in 2025 [ic3], still lacks a connected
Verification of Payee provider. The [ten gaps](#the-ten-most-important-open-gaps) are listed with their records.

**The quantum picture moved this week, and Purser's design choices held.** On 30 November 2026 Anthropic published a
quantum, quasi-polynomial-time algorithm for certain module-lattice problems [lattices]; the Cryptography Incident
Review Group judged it "galactic" against ML-KEM and ML-DSA but recommended the highest security level, hybrids
across different mathematical foundations and agile systems [cirg]. Purser already has a hash-based leg on its
long-lived evidence, an ML-DSA-87 suite, a FrodoKEM archive suite (unstructured lattice) built and off, and a kill
switch rehearsed on 4 December. NIST finalised its transition report on 27 October 2026 [nist-news], keeping 2035 as
the end of quantum-vulnerable algorithms in its standards [ir8547]; the EU expects high-risk use cases to finish by the end of 2030 [eu-roadmap];
FN-DSA (FIPS 206) and HQC (FIPS 207) are still not published as drafts [nist-news].

**The plan, in one line per horizon:**

- **Next 6 months:** put the bank credential behind a quorum, switch on what is built (keys, notaries, checkpoints,
  code transparency), buy an independent penetration test, close the BEC path (Verification of Payee, first-payment
  holds), and re-pin the crypto policy to the final NIST IR 8547.
- **6 to 18 months:** ship the iPhone approval app with the Secure Enclave ML-DSA leg, move to an attested engine
  with physical attacks in its threat model, adopt post-quantum TLS certificates when Cloudflare's Merkle Tree CA
  ships, rebuild the agents around capability-based control flow, and become contract-ready for banks under DORA.
- **18 to 36 months:** decide, standard by standard, when a classical leg may go (not before 2030); add a third
  signature family when NIST selects one; formally verify the execution guard; and decide whether the Purser Key
  becomes a product (it would then fall under the Cyber Resilience Act).

## Where Purser stands

Read from the repository on 4 December 2026 (branch `pq-integration`), and from three branches not yet merged into it,
named where used. Nothing in this section is new work.

| Area | What exists | Status | Record |
|---|---|---|---|
| The money path | Passkey over SHA-256 of the exact terms; execution guard re-verifies hash, signature and window; payout row written before the bank call; webhooks only ask | **Live** on the test preview (a live check refused one cent more under the same signature, 2 December) | [assurance.md](../assurance.md), [zero-trust report](../zero-trust/report.json) |
| Testing depth | 894 tampered proof copies refused; 0 money invariants broken in 317 chaos scenarios; 1,102,845 TLA+ states, no error; 4,502 planted bugs caught by mutation testing | Offline, test world | [README.md](README.md#what-we-did-with-evidence) |
| Post-quantum signatures | Audit checkpoints, money-row intents, manifests, proof bundles: Ed25519 + ML-DSA-65 (or -87), both must verify | Done since 30 Nov / 4 Dec 2026 | [post-quantum.md](post-quantum.md) |
| Post-quantum key exchange | X25519MLKEM768 on both workers.dev hosts and to all 7 partner hosts | Measured; purseragent.com and the Workers' own outbound TLS **not measured** | [post-quantum.md](post-quantum.md#tls-key-exchange) |
| Approvals | Passkeys **ES256 (classical)**; an ML-DSA-87 leg wrapped under the passkey's PRF output, hybrid by default for new keys; a security-key leg kind ready, no key tested | Platforms ship no ML-DSA passkeys; Yubico's is a beta | [post-quantum.md](post-quantum.md#passkeys-not-post-quantum-yet), [pq-passkey.md](pq-passkey.md) |
| Family diversity | Anchor seal: Ed25519 + ML-DSA-65 + SLH-DSA-SHA2-192s; FrodoKEM-976 archive suite (off) | Built; no committed record sealed yet | [post-quantum.md](post-quantum.md#beyond-post-quantum), [pq-families-research.md](pq-families-research.md) |
| Crypto agility | One allow-list for every scheme; drill switched schemes off one at a time, 24 of 24 checks per scenario | Rehearsed 4 Dec 2026 | [crypto-drill record](../evidence/crypto-drill-2026-12-04.json) |
| Research prototypes, off the money path | Threshold ML-DSA (2 of 3, trusted dealer, patents pending); FHE limit checks (SEAL 4.1.2, before its security update); STARK proof per payment (not wired into the engine) | Off by default | [threshold-mldsa.md](threshold-mldsa.md), [fhe.md](fhe.md), [stark-proofs.md](stark-proofs.md) |
| Confidential computing | SEV-SNP and TDX verifiers against real vendor reports; measured-engine release decision | **No CVM rented, no engine runs in one** | [confidential-engine.md](confidential-engine.md), [confidential-notary.md](confidential-notary.md) |
| AI around the money | Agents propose, code decides; all 380 hostile tool calls handled right by code (370 stopped, 10 the invoice's right payment within the limit); AI provenance signed per step on the runner; AP2-shaped mandate chains | Purser Cloud's engine records no provenance; not AP2's wire format | [ai-provenance.md](ai-provenance.md), [agent-attestation.md](agent-attestation.md) |
| Notaries | Owner notaries N1/N2, partner-notary protocol with a 17-case conformance kit | **None deployed with keys pinned; no partner runs one** | [approval-notary.md](approval-notary.md), [partner-notaries.md](partner-notaries.md) |
| Hardware | iOS Secure Enclave leg (Swift never compiled); Purser Key firmware runs in an emulator only (`purser-key-firmware` branch) | Not built on hardware | [app-enclave.md](app-enclave.md) |
| Sentinel | Design 83, operation 43, findings 62 (weakest: post-quantum); 7 layers live, 7 integrated not live, 3 in progress (on its own base) | Record on the `sentinel-upgrade` branch | `security/record/sentinel.json` on `sentinel-upgrade` |
| Controls and compliance | 42 controls: implemented 41, tested 40, deployed as a record shows 18, **independently verified 0**; 125 requirements of 9 frameworks, 14 gaps | Readiness, not audited | [controls.md](../controls.md), [compliance/README.md](../compliance/README.md) |
| Crypto Steward | Policy v3: 21 findings, 0 critical, 0 high, 5 medium | Its policy still pins NIST IR 8547's **draft** of November 2024 (`src/crypto/steward/policy.ts`) | [crypto-steward.json](../evidence/crypto-steward.json) |

On `pq-integration` the three layers Sentinel scored "in progress" (hybrid passkeys, held-out evaluation, the formal
approval model) now have their files; none of the layers has an owner's live attestation, because
`docs/evidence/live/` does not exist yet. Two more pieces of work sit on unmerged branches: post-quantum certificates
and the FN-DSA/HQC/LMS families (`pq-families`), and the Purser Key emulator (`purser-key-firmware`).

### The ten most important open gaps

Ranked by impact: what an attacker or a failure could do to money, to evidence, or to Purser's ability to sign a
bank as a customer. Each is drawn from the repository's own records; none is new.

| # | Gap | Impact | Where the repository says so |
|---|---|---|---|
| 1 | **The bank key is not behind the notaries.** A deployment that runs its own code in the Cloudflare account and holds the Airwallex key can call Airwallex directly and pay without any co-signature; the same account holds the sealing key and checkpoint secret and can rewrite a company's history there; a runner host taken with its keys is out of scope. | **Critical**: one compromised account or host moves money | zero-trust open risks `cloudflare-deploy-with-the-bank-key`, `cloud-secrets-in-the-worker`, `cloudflare-account-rewrites-history`, `runner-host-with-keys` ([report.json](../zero-trust/report.json)); [partner-notaries.md](partner-notaries.md#limits) |
| 2 | **On an iPhone, the page chooses what the CFO reads.** Secure Payment Confirmation, which makes the browser show payee and amount, exists only in Chrome and Edge on desktop and Android; Safari, Firefox and every iOS browser lack it. The code-transparency key is not committed, so the deploy gate is staged, not enforced. | **High**: a swapped script can get exact-terms signatures for terms the CFO did not mean | `relay-serves-another-script` ([report.json](../zero-trust/report.json)); [code-transparency.md](code-transparency.md) |
| 3 | **Most defences are built, not live.** Sentinel: operation 43 against design 83; notaries, key transparency, code transparency, payment controls, BYOK, SPC and go-live integrated but not live; `cloud/wrangler.jsonc` still holds placeholders; no deployment has the cloud checkpoint key set; no notary has a link key pinned. | **High**: protections a partner reads about do not yet act | Sentinel record (`sentinel-upgrade`); `audit-anchors-not-signed`; [post-quantum.md](post-quantum.md#the-link-to-the-approval-notaries) |
| 4 | **No independent assurance, one maintainer.** 0 of 42 controls independently verified; no third-party penetration test; no threat-led test (DORA Arts. 26–27); OpenSSF Scorecard Code-Review 0; no second human reviewer of the money path. | **High**: the first question any bank's due diligence asks | [controls.md](../controls.md); [SECURITY-MAPPING.md](SECURITY-MAPPING.md#gaps-in-one-list); [README.md](README.md#the-supply-chain-details) |
| 5 | **The BEC path.** No Verification of Payee provider is connected (the result in the signed terms comes from whoever planned the payment); a supplier's own mailbox taken over passes the mail checks; an inflated first invoice (fewer than 4 paid payments in that currency) waits only for the CFO; four eyes counts passkeys, not people. | **High**: the largest real-world loss category for a company's money out | [bank-file.md](../integrations/bank-file.md#verification-of-payee); `invoice-mail-sender`, `no-limit-per-invoice`, `four-eyes-is-two-passkeys` ([report.json](../zero-trust/report.json)) |
| 6 | **Ledger and host integrity on the runner.** Whoever writes the ledger file can lower the policy, write a limit to pay alone as if it were a test company's default, or mark a payment as begun, which is stopped before sending only if Airwallex's own transfer approval is on; root keys are files and Worker secrets; FROST and the KMS signer are built but not wired. | **High / medium**: depends on host compromise | `ledger-file-written`, `backup-from-before-the-plan` ([report.json](../zero-trust/report.json)); [key-custody.md](key-custody.md) |
| 7 | **Approval cryptography is classical at its root.** Every passkey signs ES256; the post-quantum leg is a software key unlocked by the passkey's PRF, not a hardware-attested key; the iOS enclave app is not built; an ML-DSA approval gets no offline receipt. | **Medium now, rising**: forgery needs a quantum computer at approval time, but long-lived records depend on it | [post-quantum.md](post-quantum.md#passkeys-not-post-quantum-yet); [app-enclave.md](app-enclave.md#limits) |
| 8 | **Legal and regulatory foundations.** No incorporated operator or LEI; no DORA Art. 30 contract; no signed data processing agreement; the GDPR Chapter V transfer mechanism recorded for four providers only, and read by no lawyer; no recorded restore test; no incident notification time; no training records; ISO/IEC 27001 clauses 4 to 10 absent. | **Medium-high**: blocks every bank contract, not a hack | [compliance/README.md](../compliance/README.md#what-needs-the-owner); [compliance controls gaps](../compliance/controls.md#gaps-in-one-list) |
| 9 | **The AI layer's residual risks.** The injection screen is a pattern list; MCP "untrusted" labels are advice to a client's model; no test poisons the precedent store; Purser Cloud's engine and scanned invoices record no AI provenance; a provider serving another model under the same name is not caught. Code still guards the money. | **Medium**: wrong proposals, not wrong payments, while the guard holds | [SECURITY-MAPPING.md](SECURITY-MAPPING.md); `mcp-labels-are-advice`; [ai-provenance.md](ai-provenance.md#threat-model) |
| 10 | **Long-term evidence and attestation loose ends.** No release carries the SLH-DSA signature (maintainer key absent); the transparency key is ECDSA P-256 alone; 0 witnessed checkpoint heads published live; confidential-computing chains are classical and the threat model does not yet name physical memory-bus attacks (below); AMD CRLs unchecked. | **Medium**: weakens what Purser can prove in five years | [README.md](README.md#what-we-did-with-evidence); [long-term-evidence.md](long-term-evidence.md); [confidential-engine.md](confidential-engine.md#not-done) |

## Research by topic

### 1. Post-quantum: what is still coming

**NIST's timeline, as of 4 December 2026.** The project's news page (updated 2 December 2026) lists, newest first: NIST
IR 8547 published on 27 October 2026; IR 8610 advancing nine candidates to the third round of additional signatures
on 14 May 2026; the draft of SP 800-133r3 (key generation) on 17 April 2026; the draft of SP 800-230, *Additional
SLH-DSA Parameter Sets for Limited Signature Use Cases*, on 13 April 2026; SP 800-227 on KEMs on 18 September 2025;
and HQC's selection on 11 March 2025 [nist-news]. Neither FIPS 206 nor FIPS 207 appears there, as a draft or final.

| Standard | Status on 4 Dec 2026 | What it means for Purser |
|---|---|---|
| FIPS 203, 204, 205 (ML-KEM, ML-DSA, SLH-DSA) | Final since August 2024; "can and should be put into use now" [nist-pqc] | Already used everywhere Purser decides alone |
| FIPS 206, FN-DSA (Falcon) | Not published. In November 2025 NIST wrote that the draft was "still in clearance within NIST and the Dept. of Commerce" and that it could not give a date [fips206] | Keep off; the `pq-families` branch already explains why (floating-point signing). Revisit when the initial draft appears |
| FIPS 207, HQC | Selected 11 March 2025; no draft published [nist-news] | The designed two-family archive suite (X-Wing + HQC) stays disabled |
| Additional signatures, round 3 | Nine candidates named 14 May 2026; HAWK since withdrawn; page updated 13 October 2026 [nist-r3]; NIST plans a conference in the first half of 2027 (as recorded in [pq-families-research.md](pq-families-research.md)) | No new signature family before NIST selects one |
| NIST IR 8214C, threshold call | A call for submissions, not a standard; full packages due 1 to 15 March 2027 (as recorded in [threshold-mldsa.md](threshold-mldsa.md); NIST's page returned 503 when re-checked today) | Threshold ML-DSA stays a prototype |
| NIST IR 8547 | **Final**, 27 October 2026; supports EO 14412's federal dates (2030 key establishment, 2031 signatures for high-value assets) and keeps 2035 as the end [ir8547] | The Crypto Steward still cites the November 2024 draft: re-pin it |
| SP 800-230 | Draft, April 2026 [nist-news] | Possibly smaller SLH-DSA sets for few-signature keys like the anchor seal; read when final |
| CSWP 39 (crypto agility) | Updated as CSWP 39upd1, 29 June 2026 [cswp39] | Compare the kill switch and drill against it |

**The lattice result of 30 November 2026.** Anthropic published four papers with Lean formalisations on lattice
cryptography [lattices]. The Cryptography Incident Review Group's reading: a quantum, quasi-polynomial-time algorithm
for some versions of Ring- and Module-LWE; no improvement in classical attacks, nor in quantum attacks on unstructured
lattices; against ML-KEM and ML-DSA the attack needs "vastly more computation than the best previously known attacks"
(even 2^1000 quantum operations would be "far below its cost" for the smallest sets); its gain is asymptotic in the
ring degree, while ML-KEM and ML-DSA raise their level by the module rank with the degree fixed at 256 [cirg]. Its
recommendations: continue the transition, choose the highest security level each application supports, combine
schemes "based on different mathematical foundations", design for agility, and standardise diverse designs [cirg].
The UK NCSC said on 1 December that its advice "remains unchanged" [ncsc-stmt]. A note for Purser: the asymptotic
gain grows with the ring degree, and the FHE prototype's BFV ring has degree 16,384 ([fhe.md](fhe.md#scheme-and-parameters)).
Its 128-bit estimate should be re-run against the new analysis before any use; this is not a known break.

**The EU.** The Member States' coordinated roadmap (23 June 2025) sets three milestones: first steps and national
plans by 31 December 2026; **high-risk use cases transitioned by 31 December 2030**; as much as feasible by 31
December 2035 [eu-roadmap]. A use case is high-risk "if compromising confidentiality after 10 years or more would
still cause significant damage"; the roadmap names DORA and NIS2 as the laws that already require state-of-the-art
cryptography of financial entities, and the Cyber Resilience Act's requirements for products "starting from
11.12.2027" [eu-roadmap]. It recommends "standardised and tested hybrid solutions, whenever feasible" [eu-roadmap].
The Commission's page adds that a Quantum Act was adopted in November 2026 and that a second roadmap deliverable is
in preparation [eu-pqc]. No finance-specific date was found beyond 2030 for high-risk use.

**The agencies.**

- **BSI, ANSSI and the Dutch NCSC and AIVD** signed, with partners from 18 Member States, a joint statement (30
  November 2024): "we currently strongly recommend to deploy PQC in hybrid solutions for most use-cases", and protect
  the most sensitive use cases against store-now-decrypt-later "latest by the end of 2030" [joint-2024].
- **ANSSI** "insists strongly" on hybridisation "both in the short and medium term"; the only exception it names is
  hash-based signatures (SLH-DSA, XMSS, LMS); hybridisation is mandatory for its regulated scope; for signatures,
  "simple concatenation" of a classical and a post-quantum signature meets its requirements; it aims at PQC
  requirements for product qualification "from 2027"; it issued its first two visas for lattice PQC products (Thales,
  Samsung) in October 2025 [anssi-faq]. Purser's hybrid records are concatenations with both halves required, which
  appears to meet that bar (our reading, not ANSSI's).
- **ENISA** published version 3 of the ECCG *Agreed Cryptographic Mechanisms* on 3 December 2026, with a report on
  hybridisation standards (30 April 2026) [enisa-acm]. Not yet read for this page: a signal below.
- **The UK NCSC** points to 2031 for high-priority systems and 2035 to finish [ncsc-stmt][ncsc-time], and on 3
  December 2026 published that "all organisations that use cryptography should consider cryptographic agility" [ncsc-agility].

**Post-quantum in TLS authentication.** Key exchange is solved for Purser; authentication is not. RFC 10024 (August
2026) standardised the hybrid groups X25519MLKEM768, SecP256r1MLKEM768 and SecP384r1MLKEM1024 [rfc10024]; pure ML-KEM
groups are still a draft (draft-ietf-tls-mlkem-11) after contested last calls [tls-mlkem]. For certificates, Cloudflare
(29 September 2026) said it will run a public CA issuing Merkle Tree Certificates at no cost, after an experiment with
Chrome that it wound down in August 2026 [cf-mtc]; it targets full post-quantum security, authentication included, by
2029 [cf-2029]. KEM-based authentication (KEMTLS, AuthKEM) remains an individual draft, -08 of October 2026 [authkem].
Purser's hosts run on Cloudflare: MTC is the likely first post-quantum certificate they can get. The unmerged
`pq-families` branch already measures that Purser's TLS authentication is classical on all 9 hosts.

**Post-quantum in hardware.**

| Platform | State on 4 Dec 2026 | Source |
|---|---|---|
| Apple | ML-DSA-65/-87 and ML-KEM in the Secure Enclave from iOS 26; no ML-DSA passkeys | [app-enclave.md](app-enclave.md) (opened 4 Dec 2026) |
| Android | ML-DSA in the TEE from API level 37, not StrongBox; no documented key attestation for it | [app-enclave.md](app-enclave.md) |
| Yubico | Public beta of a PQC YubiKey since 3 November 2026, "not production use" | [post-quantum.md](post-quantum.md#hardware-security-keys-a-post-quantum-leg-kind) |
| TPM 2.0 | TCG published Library Specification v1.85 (22 March 2026) with ML-KEM (endorsement keys) and ML-DSA (attestation keys) [tcg]; shipping TPMs implementing it were not found | [tcg] |
| HSMs | Thales Luna firmware 7.9.0+ offers ML-DSA and ML-KEM, with a CAVP validation [thales]; AWS KMS offers ML-DSA-44/65/87 keys since 13 June 2025 [aws-kms] | [thales], [aws-kms] |

**When to drop the classical leg.** Not yet, and not on a date of Purser's choosing. Every EU agency read here
recommends hybrid for now [joint-2024][anssi-faq]; NIST accommodates hybrid as "more conservative" [ir8547]; the
CIRG now recommends hybrids across different foundations [cirg]. NIST's own dates make the classical leg worthless
for security after 2035 (disallowed), but a classical leg costs Purser little (64 bytes of Ed25519 per record) and
guards against a flaw in a young post-quantum implementation. The decision rule proposed below: keep both legs at
least until 2030; drop a classical leg only for a use whose standard and whose relevant agencies allow pure
post-quantum, and keep a hash-based leg on evidence meant to outlast that.

### 2. After post-quantum

**Verifiable computing.** Purser's STARK proves four rules of a payment, not "the policy", and does not prove the
SHA-256 terms hash inside ([stark-proofs.md](stark-proofs.md#what-is-not-proven)); its own next step is a zkVM that
runs SHA-256 and the canonical parse natively. Two cautions from this week: zkVMs that use lattice commitments (the
lattice variant of Jolt) rest on module-SIS, which Anthropic's result touches asymptotically, and a16z's note on it
advises keeping both lattice and hash-based options [a16z]. Hash-based STARK zkVMs avoid that assumption. Soundness of
the circuits is the other risk: formal verification of whole zkVMs is starting (CertiK reported a soundness proof of
zkWasm's core circuits on 28 September 2026, a vendor claim not reviewed here) [certik].

**FHE and MPC in finance.** The use case that fits payments is fraud-data sharing without disclosure: Mastercard and
Singapore's IMDA tested FHE so that a bank can ask whether an IBAN is high-risk abroad without revealing it [fpf]. Purser already has this shape twice: an RFC 9497 PSI for shared fraud
intelligence (classical, inside X-Wing HPKE) and the FHE limit check, both off ([fraud-intel.md](fraud-intel.md),
[fhe.md](fhe.md)). Nothing found suggests FHE belongs on an approval path.

**Confidential computing.** GPU TEEs are in production for AI: Apple extended Private Cloud Compute to Google Cloud
with NVIDIA confidential computing, Intel TDX and Google's Titan chip (Apple, 2026) [apple-pcc]. The counterweight is
physical: TEE.fail (Georgia Tech and Purdue, October 2025) used a DDR5 memory-bus interposer to extract keys from
Intel TDX and AMD SEV-SNP with ciphertext hiding, "including in some cases secret attestation keys from fully updated
machines", and to forge attestations [teefail]; Intel's advisory says such physical attacks remain out of scope for
it [intel-teefail]. Purser's confidential engine claims protection against "the cloud host operator" and lists side
channels, but not memory-bus interposers ([confidential-engine.md](confidential-engine.md#what-this-protects-against-and-what-it-does-not)).
A TEE is therefore defence in depth against a remote or software attacker, not against the provider's own staff with
physical access.

**Formally verified implementations.** Verification proves what was specified, and specifications can be wrong:
Symbolic Software reported three findings in libcrux's ML-DSA on 17 February 2026, including a norm check made dead
code by a wrong constant, a missing bounds check, and a specification error that "makes AVX2 proofs unsound" [libcrux].
Purser builds libcrux's ML-DSA verifier to WebAssembly as a candidate second verifier, not yet on the money path
([libcrux-wasm.md](libcrux-wasm.md)), and the Purser Key emulator signs with it (unmerged `purser-key-firmware`
branch). The lesson matches Purser's existing practice: two independent implementations that must both accept, plus
official test vectors ([pq-assurance.md](pq-assurance.md)); libcrux should be held to the same vectors before it
counts.

**AI-agent security.**

- *Prompt injection.* "The Attacker Moves Second" (USENIX Security 2026; authors from Anthropic, Google DeepMind,
  OpenAI, ETH Zurich and others) bypassed 12 recent defences with attack success "above 90%" under adaptive attacks,
  most of which had reported near zero [nasr]. Architectural defences that take control flow away from untrusted text,
  such as Google DeepMind's CaMeL (March 2025), are the direction [camel]. Purser's strongest defence is already
  architectural: no model output can approve, pay or change a signed term.
- *Agent identity.* The IETF WIMSE working group adopted *AI Identity Management System* (draft-ietf-wimse-aims-00, 15
  September 2026), which composes WIMSE and OAuth rather than inventing protocols [aims]; the OpenID Foundation
  launched an Agent Auth (AAuth) working group on 24 November 2026 [aauth]; AP2's latest release is still v0.2.0 (28
  April 2026) [ap2]; the W3C Verifiable Credentials Data Model 2.0 is a Recommendation [vc2]. Purser's mandate chains
  follow AP2 v0.2's types but not its SD-JWT wire format ([agent-attestation.md](agent-attestation.md#limits)).
- *Model provenance and content credentials.* C2PA's specification 2.2 covers content credentials [c2pa]; nothing
  found standardises a signed record of which model produced a business decision. Purser's per-step AI provenance is
  ahead of a standard here, on the runner only.

**Quantum networking and QKD.** The agencies advise against it. BSI, ANSSI, the Netherlands NLNCSA and the Swedish
NCSA (26 January 2024): QKD "is not yet sufficiently mature from a security perspective" and the clear priority is
migrating to post-quantum cryptography [qkd-2024]. The UK NCSC (5 August 2025): QKD "does not provide
authentication", the NCSC "will not support the use of QKD for government or military applications", and it should
not count as evidence of data-in-transit security [ncsc-qkd]. The NSA's position, as quoted in
[post-quantum.md](post-quantum.md#what-purser-does-not-do-and-why), is the same.

**Post-quantum privacy primitives.** Practical post-quantum anonymous credentials exist as research: Post-Quantum
Privacy Pass with zkDilithium gives 85–175 KB tokens, 0.3–5 s to make and 20–30 ms to verify at 115-bit proof
security (Cloudflare Research and others, 2023) [ppass]. zkDilithium is a module-lattice variant, so the 30 November
result applies to its assumption too. Purser has no use for blind signatures on the money path; a possible later use
is suppliers proving attributes (registered, VAT-valid) without revealing more.

**Crypto agility as an operational discipline.** NIST CSWP 39upd1 (29 June 2026) and the NCSC (3 December 2026) both
treat agility as a property to improve continuously, not a switch [cswp39][ncsc-agility]. Purser's allow-list, drill
and steward match this; what is missing is that they run on a schedule (the steward does not yet run nightly) and that
the policy follows the final documents.

### 3. What attackers will do

- **BEC, industrialised by AI.** IC3's 2025 report: 24,768 BEC complaints and $3,046,598,558 in reported losses (2024:
  21,442 and $2,770,151,146); over $30 million of BEC losses involved AI; 22,364 complaints with AI-related information
  and $893,346,472 in losses [ic3]. Europol's IOCTA 2026 describes "enhanced realism in business email compromise (BEC)
  and CEO fraud" from generative AI, voice bots pre-screening victims "at industrial volume", and expects criminal
  adoption of agentic AI "to raise the threat from OFS to unprecedented levels" [iocta].
- **Supply chain.** Self-propagating npm worms are now a recurring campaign: Microsoft described ChainDrop (4 August
  2026), a "Mini Shai-Hulud" credential stealer in more than 400 compromised packages that republished itself through
  stolen tokens [chaindrop]. Purser ships on npm and installs hundreds of packages.
- **Harvest now, decrypt later.** The EU calls data high-risk when its confidentiality matters for 10 years or more
  [eu-roadmap]. Invoices, bank details and audit packs are kept for years ([retention.md](../compliance/retention.md));
  Purser's own channels are hybrid, but Web Push, the ICC exchange and the Workers' subrequests are classical or not
  measured ([post-quantum.md](post-quantum.md#harvest-now-decrypt-later)).
- **Attacks on agents that pay.** A July 2026 study found 33 structural vulnerabilities across three agentic-commerce
  platforms, AP2 among them, and separates deterministic protocol-level attacks from probabilistic prompt attacks [aip].
  Combined with adaptive prompt injection [nasr], the working assumption must be that an agent's reading of an invoice
  can be steered, and only code and the CFO's signature decide.

### 4. What banks and regulators will require

| Regime | Status on 4 Dec 2026 | What it asks of Purser |
|---|---|---|
| DORA | In application; the ESAs published the first list of designated critical ICT third-party providers on 18 November 2025 [esas-ctpp] | As an ICT provider to banks: Art. 30 contract clauses, incident notification inside the bank's own limits, exit plans, register entries, taking part in the bank's testing ([dora.md](../compliance/dora.md)) |
| PSD3 / PSR | Council position adopted 29 October 2026; Parliament's ECON committee approved on 1 December 2026; plenary vote set for 14 December; the PSR applies 21 months after entry into force, so its fraud rules not before late 2028 [psr] | Payee verification and fraud liability move onto the PSP when its monitoring or payee checks fail; Purser's VoP field and first-payment holds become a selling point |
| EU AI Act | The AI Omnibus entered into force on 27 July 2026: Annex III high-risk rules apply from **2 December 2027**, Annex I from 2 August 2028; the AI-literacy requirement for companies was simplified [omnibus] | Purser reads itself as not high-risk ([ai-act-classification.md](../compliance/ai-act-classification.md)); a lawyer should confirm before December 2027. The Art. 4 literacy gap needs re-reading against the amended text |
| eIDAS 2 (EUDI wallet) | Art. 5f(2): private relying parties in banking and other sectors that must use strong user authentication for online identification shall accept the wallet, micro and small enterprises excepted [eidas]; secondary sources date this 24 December 2027 | Purser's bank partners will accept wallets; Purser itself may be exempt while small. The wallet could later bind an approver to a verified person, which closes "four eyes counts passkeys" |
| Instant payments and VoP | Verification of Payee mandatory for euro-area PSPs since 9 October 2025, for standard and instant euro transfers; non-euro Member States 9 July 2027 [ipr] | Banks already run VoP; Purser should consume its result, not compute its own |
| Cyber Resilience Act | Product requirements from 11 December 2027 (as cited in the EU roadmap) [eu-roadmap] | Applies if Purser places products with digital elements on the EU market: the Purser Key, the PQ Authenticator extension, possibly the SDKs |

## Threats 2027–2030

| Threat | Likelihood for Purser (estimate) | What already stands in its way | What is missing |
|---|---|---|---|
| Deepfaked CFO or supplier asking a person to change bank details or approve "urgent" terms | **High**: the leading loss category, now AI-assisted [ic3][iocta] | Only the CFO's passkey over the exact terms approves; a voice or video cannot sign | VoP from a provider; a hold on new or changed payees for first payments; approving on a phone where the page, not the browser, shows the terms (gap 2) |
| Compromise of the Cloudflare account, a deploy token or the runner host | **Medium** | Notaries, key transparency, code transparency, evidence sink: all built | They are not live, and the bank key is not behind them (gaps 1, 3) |
| npm or GitHub supply-chain worm reaching a build or a maintainer token | **Medium-high** [chaindrop] | Pinned Actions, locked installs, attested deploys with no secrets in the build job, Harden-Runner egress blocks | Install scripts in development, a second maintainer, signed commits |
| Adaptive prompt injection in invoices steering the Reader or Payer | **High** that it is tried; **low** that it pays, while code decides [nasr] | Zod parsing, code's own reading check, the hostile-model eval, no model approves | Capability-based control flow for every tool that touches money; adaptive red team; provenance in the cloud engine |
| Harvest now, decrypt later of invoices, IBANs and audit packs | **Medium** over 10 years | Hybrid TLS, X-Wing sealing, AES-256 at rest | Workers' outbound TLS measured; Web Push and ICC are partners' formats |
| Cryptanalysis of module lattices improving (AI-assisted) | **Unknown**; the CIRG expects the new attack "will be improved" [cirg] | Hybrid with Ed25519; SLH-DSA on the anchor seal; ML-DSA-87 suite; FrodoKEM suite built; one switch | ML-DSA-87 as the default for new chains; an outside review of FrodoKEM before enabling it |
| Physical or firmware attacks on TEEs used by notaries or the engine | **Low-medium** | Pinned measurements, TCB floors, refusing debug and SMT | Threat model and provider choice that account for interposers [teefail] |
| A cryptographically relevant quantum computer | **Low before 2030** on public information; agencies plan for 2030–2035 [eu-roadmap][ir8547] | Hybrid records, hybrid TLS, Shamir backups | Post-quantum passkeys (platforms), certificates (CA), partners' formats |
| Regulatory exposure: a bank's DORA audit or a PSR liability dispute | **High** once a bank signs | Evidence packs, controls map, DORA readiness | Contracts, independent test, incident timing (gaps 4, 8) |

## Roadmap

Ranked within each horizon by risk reduced per unit of effort. Effort is an **estimate**, in engineer-weeks unless
said, before review. "Decision" is what only the founder can decide.

```mermaid
gantt
  title Purser Security, 36 months from December 2026 (horizons, not commitments)
  dateFormat YYYY-MM
  axisFormat %b %Y
  section Next 6 months
  Bank key behind a quorum           :a1, 2026-12, 2027-03
  Switch on what is built            :a2, 2026-12, 2027-02
  Independent penetration test       :a3, 2027-02, 2027-05
  Close the BEC path                 :a4, 2027-01, 2027-04
  Crypto policy to final IR 8547     :a5, 2026-12, 2027-01
  Legal foundations                  :a6, 2026-12, 2027-06
  section 6 to 18 months
  iPhone approval app, enclave leg   :b1, 2027-06, 2027-12
  Attested engine, physical threats  :b2, 2027-07, 2028-01
  PQ TLS certificates (MTC)          :b3, 2027-06, 2028-06
  Capability-based agents            :b4, 2027-06, 2027-12
  Bank-ready under DORA, ISO stage 1 :b5, 2027-06, 2028-06
  section 18 to 36 months
  Classical-leg decisions            :c1, 2028-06, 2029-12
  Third signature family, HQC        :c2, 2028-06, 2029-12
  Verified execution guard           :c3, 2028-09, 2029-09
  Purser Key: product or not         :c4, 2028-06, 2028-12
```

### Next 6 months (December 2026 to May 2027)

| Rank | What | Why | Dependency | Effort (estimate) | Owner's decision |
|---|---|---|---|---|---|
| 1 | **Put the bank credential behind a quorum.** A release gate outside Cloudflare holds the Airwallex key and sends a transfer only with the CFO's signature and k notary co-signatures it verifies itself; turn on Airwallex's own transfer approval for every company meanwhile | Closes gap 1, the only path where one compromised account pays | Airwallex API scoping and transfer approval (partner); N1/N2 deployed | 4–6 weeks | Where the gate runs (owner's node, an EU CVM, or a partner); accept that payments wait when the gate or notaries are down |
| 2 | **Switch on what is built.** Commit the code-transparency key; set the cloud checkpoint key; pin notary link keys both ways; deploy N1/N2; set the release SLH-DSA key; start the witness; write the owner's live attestations Sentinel reads; merge `sentinel-upgrade`, `pq-families` and `purser-key-firmware` after review | Moves Sentinel's operation score toward its design score; closes gap 3 and part of 10 | Owner's time and key ceremonies only | 2–4 weeks of owner time | Key ceremony: who holds which share; which hosts |
| 3 | **Buy an independent penetration test** of the approval path and Purser Cloud, and an outside cryptographic review of `frodokem.ts` and the hybrid record code | Gap 4; the precondition for any bank | Vendor; budget | 2–4 weeks of vendor time plus 2–4 weeks of fixes | Budget (not priced here) and scope |
| 4 | **Close the BEC path.** Consume a real VoP result (through Airwallex or a bank partner) into the signed terms; hold any payment to a new or changed IBAN until VoP matches and the cooling-off ends; require a second person for a first payment above a floor; make SPC required above a threshold where the browser has it, and refuse that threshold on browsers without it | Gap 5, the largest real loss category [ic3] | A VoP provider (partner) | 3–6 weeks | Default thresholds; whether a CFO on iPhone may approve large first payments before the app exists |
| 5 | **Follow this week's research in policy.** Re-pin the Crypto Steward to NIST IR 8547 final and check its tables; make ML-DSA-87 the default suite for new chains; re-estimate the FHE prototype's parameters against [cirg]; read ENISA's ACM v3 and record what changes; schedule the steward nightly | Keeps the cryptographic posture tied to current documents | None | 1–2 weeks | Accept larger records (4,627-byte signatures) |
| 6 | **Legal foundations.** Turn the company into a BV ([its papers](../compliance/README.md)) and get an LEI; sign data processing agreements; have a lawyer read the recorded transfer mechanism per US provider; set and staff an incident notification time; run the Purser Cloud restore drill; record training | Gap 8; every bank contract waits on it | Lawyers, providers | Founder's time over months | Jurisdiction and entity; who is the second person |
| 7 | **A second human.** A deputy for incident and security roles and a second reviewer for the money path; ruleset requiring a review | Gap 4; Scorecard's Code-Review 0 | Hiring or a trusted contractor | Ongoing | Who, and what they may merge |

### 6 to 18 months (June 2027 to May 2028)

| Rank | What | Why | Dependency | Effort (estimate) | Owner's decision |
|---|---|---|---|---|---|
| 1 | **Ship the iPhone approval app** with the Secure Enclave ML-DSA leg and App Attest, showing terms it hashed itself; confirm Apple's signature format and per-signature biometry on a device | Closes gap 2 on the CFO's own phone, and gives a hardware post-quantum leg (gap 7) | Apple: iOS 26 APIs, App Store review | 2–4 months | Native app now, or wait for platform post-quantum passkeys (no date from any platform) |
| 2 | **Run the measured engine and notaries in attested VMs**, with physical memory-bus attacks named in the threat model, a provider chosen for physical control, AMD CRLs checked, and the bank credential released only to an attested instance | Moves trust off Cloudflare's account for execution; honest about what TEEs do not stop [teefail] | A CVM provider (IONOS or Google Cloud in the existing recommendation); AMD/Intel | 2–3 months; list prices on the order of USD 75 a month per small VM | Provider; whether a TEE counts as a control or only as defence in depth |
| 3 | **Post-quantum TLS certificates.** Opt in to Merkle Tree Certificates when Cloudflare's CA issues them and Chrome trusts them; an ML-DSA leaf key where offered; keep measuring | The last classical step on Purser's own hosts | Cloudflare's CA and Chrome [cf-mtc]; the PLANTS draft | Days of configuration, if hosted on Cloudflare | Opt in early (during a trial) or at general availability |
| 4 | **Rebuild the agents around capability-based control flow.** The plan comes only from trusted input; invoice text can fill fields but never choose a tool; every money-affecting tool call checked against policy before it runs; an adaptive red team per release; a precedent-poisoning test; AI provenance in Purser Cloud's engine | Gap 9; the defence the research says survives adaptive attacks [nasr][camel] | None | 1–3 months | How much agent autonomy to keep |
| 5 | **Agent identity on standards.** Map agent identity keys and mandates to draft-ietf-wimse-aims and AP2's SD-JWT form (a converter, hybrid signatures kept inside) | Interoperability with banks' and merchants' agents | IETF, OpenID AAuth, AP2 | 1–2 months | Which standard to follow first |
| 6 | **Bank-ready under DORA and ISO/IEC 27001 stage 1**: contracts on the Art. 30 clauses, ISO clauses 4–10 (risk treatment, internal audit, management review), a lawyer's AI Act reading before 2 December 2027, an EUDI-wallet plan for 24 December 2027 if in scope | Gap 8; banks' procurement | Auditors, lawyers | 6–12 months, mostly founder and outside time | Certify (cost) or stay "ready" |
| 7 | **Online threshold signing**: FROST for the Ed25519 legs of notaries and checkpoints; threshold ML-DSA stays a prototype until NIST's process and the patents settle | Removes whole keys where they are used (gap 6) | NIST IR 8214C process; licences | 1–2 months for FROST | Whether to license a threshold ML-DSA |

### 18 to 36 months (June 2028 to December 2029)

| Rank | What | Why | Dependency | Effort (estimate) | Owner's decision |
|---|---|---|---|---|---|
| 1 | **Classical-leg decisions, use by use.** Keep both legs through 2030; for each use, drop the classical leg only when its standard and the agencies Purser answers to allow pure post-quantum; never drop the hash-based leg on long-lived evidence | NIST disallows classical after 2035 [ir8547]; the EU wants high-risk done by 2030 [eu-roadmap] | ANSSI, BSI, ENISA positions; IETF | Small per use, once decided | A yearly review, dated, against the signals below |
| 2 | **A third signature family and HQC.** A verify-capable SQIsign or UOV-family leg on the anchor seal once NIST selects one; the X-Wing + HQC archive suite once FIPS 207 is final and an implementation passes official vectors | Diversity the CIRG recommends [cirg] | NIST round 3 and FIPS 207 | 1–2 months each | Accept new code on long-lived evidence |
| 3 | **Verify the execution guard formally**, beyond the TLA+ model: the terms hashing, the signature re-check and the window, in a language with a verifier (Rust with hax or Aeneas, or Lean), with the TypeScript kept as a second implementation | The money path's invariants proven of code, not of a model | Tools' maturity | 3–6 months | Whether to move the guard to Rust |
| 4 | **The Purser Key: product or not.** Hardware prototype (Cardputer, then nRF52840 with SE050), masked ML-DSA, side-channel tests; if sold, CRA conformity and EUCC certification | A screen Purser controls ends "the page chooses what the CFO reads" for good | Hardware partners; CRA from 11 December 2027 [eu-roadmap] | 6–12 months to a certified device (estimate, high uncertainty) | Go or no-go on a hardware business |
| 5 | **Privacy-preserving fraud network with partners**: the PSI with a post-quantum OPRF when one is standardised; FHE only with an audited library, a re-estimated parameter set and a partner who asks | Fraud data sharing without disclosure is what banks want | Partners; standards | 2–4 months | Which partners, under which contract |
| 6 | **PSR-era features**: consume payee verification and monitoring results banks must provide; evidence packs shaped for PSR fraud-liability disputes | The PSR's fraud rules apply from late 2028 at the earliest [psr] | Final PSR text | 1–2 months | Pricing liability-related features |

## What we will not do, and why

- **Quantum key distribution.** BSI, ANSSI, NLNCSA and the Swedish NCSA call it not sufficiently mature; the UK NCSC
  will not support it for government and says it gives no authentication [qkd-2024][ncsc-qkd]. Purser is software on
  shared infrastructure, and standardised post-quantum algorithms give the confidentiality without a fibre.
- **Unstandardised schemes on the money path.** No threshold ML-DSA, FN-DSA before FIPS 206 is final, HQC before
  FIPS 207 and a trusted implementation, round-3 signatures or Classic McEliece where money is approved or paid. They
  may live behind the switch, off, as research ([threshold-mldsa.md](threshold-mldsa.md), [pq-families-research.md](pq-families-research.md)).
- **Dropping the classical leg early.** No agency read here recommends pure post-quantum for Purser's uses yet
  [joint-2024][anssi-faq]; the classical leg is cheap insurance against implementation flaws.
- **A TEE as the root of trust.** Attestation is evidence about software, not proof against the operator's hands
  [teefail]; the CFO's signature and the guard stay the decision.
- **FHE or any model on the approval path.** Approval is a person's signature over exact terms; computing on
  ciphertexts or asking a model adds nothing to that decision.
- **Pairing-based SNARKs** for anything meant to last: their assumptions fall to Shor's algorithm (as
  [post-quantum.md](post-quantum.md#what-purser-does-not-do-and-why) records).
- **Our own certificate authority.** Cloudflare's MTC CA, if it ships, does this better [cf-mtc].
- **A quantum random number generator.** A seeded OS CSPRNG is already unpredictable; the NCSC sees QRNG's value in
  rate and health monitoring, not secrecy [ncsc-qkd].
- **Claims beyond the records.** Nothing here is "quantum-proof", "certified" or "bank-grade" until a record or an
  auditor says so; live money waits for the go-live list.

## Signals to watch

| Signal | Moves | Where to check |
|---|---|---|
| FIPS 206 initial public draft published | FN-DSA from "off" to "evaluate" (the Purser Key's small signatures) | [NIST PQC news](https://csrc.nist.gov/Projects/post-quantum-cryptography/news) |
| FIPS 207 (HQC) draft, then final; an HQC implementation with official vectors | Enables the X-Wing + HQC archive suite | NIST PQC news |
| NIST's 2027 PQC conference; round-3 selection | Third signature family on the anchor seal | [NIST additional signatures](https://csrc.nist.gov/projects/pqc-dig-sig) |
| NIST threshold call: packages (March 2027) and any evaluation report | Threshold ML-DSA beyond prototype | [NIST threshold cryptography](https://csrc.nist.gov/projects/threshold-cryptography) |
| Improvements to the 30 November lattice attack; a CIRG follow-up | Default to ML-DSA-87; enable FrodoKEM after review; re-check FHE parameters | [CIRG statements](https://cirg.org/statements/1/); [formal-math lattices](https://github.com/anthropics/formal-math/tree/main/lattices) |
| ENISA ACM v3 content; ANSSI's next guide; BSI TR-02102-1 2027 | Hybrid rules and when a classical leg may go | [ENISA EUCC cryptography](https://certification.enisa.europa.eu/publications/eucc-guidelines-cryptography_en); [ANSSI PQC FAQ](https://cyber.gouv.fr/enjeux-technologiques/cryptographie-post-quantique/faq-pqc/) |
| The EU's second PQC roadmap deliverable | Finance-specific dates, if any | [EC PQC policy page](https://digital-strategy.ec.europa.eu/en/policies/post-quantum-cryptography) |
| draft-ietf-tls-mlkem published as an RFC | Pure ML-KEM allowed in TLS; not a reason to drop hybrid | [Datatracker](https://datatracker.ietf.org/doc/draft-ietf-tls-mlkem/) |
| Cloudflare's MTC CA issuing; Chrome trusting MTCs by default | Post-quantum certificates on Purser's hosts | [Cloudflare blog](https://blog.cloudflare.com/pq-ca-with-mtcs) |
| Apple, Google or Microsoft shipping ML-DSA passkeys; Yubico's PQC key leaving beta; FIDO MDS listing ML-DSA | Retire the ES256-only passkey; hardware leg | FIDO MDS3 BLOB; vendors' release notes; [Yubico PQC beta](https://www.yubico.com/pqc-beta-program) |
| TPMs shipping TPM 2.0 v1.85 | The Linux node's key host on a hardware PQ key | [TCG](https://www.trustedcomputinggroup.org/resources/documents/tpm-library-specification) |
| New TEE physical or firmware attacks; AMD/Intel post-quantum endorsement chains | The engine's TCB floors and threat model | [tee.fail](https://tee.fail/); AMD and Intel security bulletins |
| PSR published in the Official Journal (plenary 14 December 2026) | PSR-era features' dates | EUR-Lex; [EP legislative train](https://www.europarl.europa.eu/legislative-train/spotlight-JD%2023-24/file-revision-of-eu-rules-on-payment-services) |
| AI Act guidance on Annex III and finance before 2 December 2027 | Purser's own classification | [AI Act Service Desk timeline](https://ai-act-service-desk.ec.europa.eu/en/ai-act/timeline/timeline-implementation-eu-ai-act) |
| ESAs' yearly CTPP list; a bank's DORA questionnaire to Purser | Contract and testing obligations | [ESMA](https://www.esma.europa.eu/press-news/esma-news/european-supervisory-authorities-designate-critical-ict-third-party-providers) |
| IC3 2026 report (expected 2027); Europol IOCTA 2027 | Threat ranking | [IC3 annual reports](https://www.ic3.gov/annualreport/reports); [Europol IOCTA](https://www.europol.europa.eu/publications-events/main-reports/iocta-report) |
| A new npm worm wave | Supply-chain controls | GitHub Advisory Database (malware); vendors' threat blogs |
| draft-ietf-wimse-aims and OpenID AAuth drafts; an AP2 release after v0.2.0 | Agent identity mapping | [Datatracker](https://datatracker.ietf.org/doc/draft-ietf-wimse-aims/); [AP2 releases](https://github.com/google-agentic-commerce/AP2/releases) |

## Sources (opened on 4 December 2026)

Each source's own date is given; "opened" is when this page read it. Where only a page's summary or an excerpt was
read, it says so.

- [nist-pqc] NIST, *Post-Quantum Cryptography* project page (updated 2 December 2026): <https://csrc.nist.gov/projects/post-quantum-cryptography>
- [nist-news] NIST, *PQC News & Updates* (updated 2 December 2026): <https://csrc.nist.gov/Projects/post-quantum-cryptography/news>
- [ir8547] NIST, *NIST Report Provides Guidelines for Transition to Post-Quantum Cryptography Standards* (27 October 2026, updated 2 November 2026): <https://www.nist.gov/news-events/news/2026/10/nist-report-provides-guidelines-transition-post-quantum-cryptography>; the report: <https://csrc.nist.gov/pubs/ir/8547/final>
- [fips206] pqc-forum, *FIPS 206 Status Update*, R. Perlner for the FIPS 206 authors (21 November 2025): <https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/1HXzjlMUU6Y>
- [nist-r3] NIST, *Round 3 Additional Signatures* (updated 13 October 2026; summary read): <https://csrc.nist.gov/projects/pqc-dig-sig/round-3-additional-signatures>
- [cswp39] NIST CSWP 39upd1, *Considerations for Achieving Crypto Agility* (29 June 2026; abstract read): <https://csrc.nist.gov/pubs/cswp/39/upd1/considerations-for-achieving-crypto-agility/final>
- [lattices] Anthropic, `formal-math/lattices/papers`, four papers and Lean formalisation (commit of 30 November 2026; listing read): <https://github.com/anthropics/formal-math/tree/main/lattices/papers>
- [cirg] Cryptography Incident Review Group, *Initial Assessment of Anthropic's Findings on Lattice Cryptography* (statement 1, undated on the page; published with the papers): <https://cirg.org/statements/1/>
- [a16z] J. Thaler, *What Anthropic's quantum algorithms mean for lattice-based proof systems and Jolt* (a16z, 1 December 2026; summary read): <https://www.a16z.news/p/what-anthropics-quantum-algorithms>
- [ncsc-stmt] UK NCSC, *NCSC statement on recent post-quantum cryptography research* (1 December 2026): <https://www.ncsc.gov.uk/news/ncsc-statement-on-recent-post-quantum-cryptography-research>
- [ncsc-agility] UK NCSC, *Cryptographic agility: part of your PQC migration* (3 December 2026): <https://www.ncsc.gov.uk/blogs/cryptographic-agility-part-of-your-pqc-migration>
- [ncsc-time] UK NCSC, *Timelines for migration to post-quantum cryptography* (20 March 2025; summary read): <https://www.ncsc.gov.uk/guidance/pqc-migration-timelines>
- [ncsc-qkd] UK NCSC, *Quantum networking technologies* (5 August 2025): <https://www.ncsc.gov.uk/paper/quantum-networking-technologies>
- [eu-roadmap] NIS Cooperation Group, *A Coordinated Implementation Roadmap for the Transition to Post-Quantum Cryptography* (23 June 2025; page updated 3 September 2026) and its PDF: <https://digital-strategy.ec.europa.eu/en/library/coordinated-implementation-roadmap-transition-post-quantum-cryptography>
- [eu-pqc] European Commission, *Post-Quantum Cryptography* policy page (search excerpt read): <https://digital-strategy.ec.europa.eu/en/policies/post-quantum-cryptography>
- [joint-2024] Partners from 18 EU Member States, *Securing Tomorrow, Today: Transitioning to Post-Quantum Cryptography* (BSI, 30 November 2024): <https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/Crypto/PQC-joint-statement.html>
- [anssi-faq] ANSSI, *FaQ sur la Cryptographie post-quantique (PQC)* (undated page): <https://cyber.gouv.fr/enjeux-technologiques/cryptographie-post-quantique/faq-pqc/>
- [enisa-acm] ENISA, *EUCC Guidelines on Cryptography*: ECCG ACM version 3 (3 December 2026) and *Hybridization of traditional cryptographic mechanisms with PQC* (30 April 2026); landing page read, documents not: <https://certification.enisa.europa.eu/publications/eucc-guidelines-cryptography_en>
- [qkd-2024] BSI with ANSSI, NLNCSA and the Swedish NCSA, *Position Paper on Quantum Key Distribution* (26 January 2024): <https://www.bsi.bund.de/SharedDocs/Downloads/EN/BSI/Crypto/Quantum_Positionspapier.html>
- [rfc10024] RFC 10024, *Post-Quantum Traditional (PQ/T) Hybrid Key Agreement Mechanisms for TLS 1.3* (August 2026; summary read): <https://datatracker.ietf.org/doc/rfc10024/>
- [tls-mlkem] draft-ietf-tls-mlkem-11, *ML-KEM Post-Quantum Key Agreement for TLS 1.3* (summary read): <https://datatracker.ietf.org/doc/draft-ietf-tls-mlkem/>
- [authkem] draft-celi-wiggers-tls-authkem-08, *KEM-based Authentication for TLS 1.3* (October 2026; search excerpt read): <https://datatracker.ietf.org/doc/html/draft-celi-wiggers-tls-authkem-08>
- [cf-mtc] Cloudflare, *Building a post-quantum certificate authority with Merkle Tree Certificates* (29 September 2026; summary read): <https://blog.cloudflare.com/pq-ca-with-mtcs>
- [cf-2029] Cloudflare, *Cloudflare targets 2029 for full post-quantum security* (7 April 2026, updated 15 July 2026; summary read): <https://blog.cloudflare.com/post-quantum-roadmap>
- [tcg] Trusted Computing Group, *New spec implements PQC measures to mitigate quantum attacks* (22 March 2026): <https://www.trustedcomputinggroup.org/news/new-computing-specification-implements-pqc-measures-to-protect-users-from-quantum-attacks>
- [thales] Thales, *Post Quantum Algorithms*, Luna Network HSM 7 documentation (last updated 15 April 2026): <https://thalesdocs.com/gphsm/luna/7/docs/network/Content/sdk/extensions/pqc/post_quantum_algorithms.htm>
- [aws-kms] AWS, *AWS KMS adds support for post-quantum ML-DSA digital signatures* (13 June 2025; search excerpt read): <https://aws.amazon.com/about-aws/whats-new/2025/06/aws-kms-post-quantum-ml-dsa-digital-signatures/>
- [teefail] *TEE.fail: Breaking Trusted Execution Environments via DDR5 Memory Bus Interposition* (Georgia Tech and Purdue; site and paper, October 2025): <https://tee.fail/>
- [intel-teefail] Intel, *INTEL-2025-10-28-001-TEE.fail* (28 October 2025; summary read): <https://www.intel.com/content/www/us/en/security-center/announcement/intel-security-announcement-2025-10-28-001.html>
- [apple-pcc] Apple Security Research, *Expanding Private Cloud Compute* (2026; summary read): <https://security.apple.com/blog/expanding-pcc/>
- [libcrux] Symbolic Software, *Even More Bugs in CE Labs' libcrux: ML-DSA* (17 February 2026; summary read): <https://symbolic.software/blog/2026-02-17-ce-labs-mldsa/>
- [nasr] M. Nasr, N. Carlini et al., *The Attacker Moves Second* (USENIX Security 2026, published 12 August 2026; abstract read): <https://www.usenix.org/conference/usenixsecurity26/presentation/nasr>
- [camel] E. Debenedetti et al., *Defeating Prompt Injections by Design* (arXiv 2503.18813, March 2025; abstract read): <https://arxiv.org/abs/2503.18813>
- [aims] draft-ietf-wimse-aims-00, *AI Identity Management System* (15 September 2026; summary read): <https://datatracker.ietf.org/doc/html/draft-ietf-wimse-aims-00>
- [aauth] OpenID Foundation, *Announcing the Agent Auth (AAuth) Working Group* (24 November 2026): <https://openid.net/announcing-the-agent-auth-aauth-working-group/>
- [ap2] Google Agentic Commerce, *AP2 releases* (v0.2.0, 28 April 2026; summary read): <https://github.com/google-agentic-commerce/AP2/releases>
- [vc2] W3C, *Verifiable Credentials Data Model v2.0* (summary read): <https://www.w3.org/TR/vc-data-model-2.0/>
- [c2pa] C2PA, *Specifications 2.2* index (summary read): <https://c2pa.org/specifications/specifications/2.2/index.html>
- [ppass] G. Policharla, B. Westerbaan, A. Faz-Hernández, C. Wood, *Post-Quantum Privacy Pass via Post-Quantum Anonymous Credentials* (ePrint 2023/414, 22 March 2023): <https://eprint.iacr.org/2023/414>
- [fpf] Future of Privacy Forum, *PETs Use Case: Preventing Financial Fraud Across Different Jurisdictions with Fully Homomorphic Encryption* (Mastercard, July 2025; search excerpt read): <https://fpf.org/wp-content/uploads/2025/07/PETs-Use-Case_-Preventing-Financial-Fraud-Across-Different-Jurisdictions-with-Fully-Homomorphic-Encryption.pdf>
- [certik] CertiK, *CertiK Formally Verifies zkWasm* (28 September 2026; search excerpt read): <https://www.certik.com/blog/certik-formally-verifies-zkwasm-proving-mathematical-soundness-of-a-leading-zkvm>
- [ic3] FBI IC3, *2025 Internet Crime Report* (published 2026): <https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf>
- [iocta] Europol, *IOCTA 2026: The evolving threat landscape* (2026): <https://www.europol.europa.eu/cms/sites/default/files/documents/IOCTA-2026.pdf>
- [chaindrop] Microsoft Security, *ChainDrop supply chain compromise: Anatomy of a self-propagating worm* (4 August 2026; summary read): <https://www.microsoft.com/en-us/security/blog/2026/08/04/chaindrop-supply-chain-compromise-anatomy-self-propagating-worm/>
- [aip] *Protocol-Level Attacks on Agentic Commerce Platforms* (arXiv 2607.21824, July 2026; summary read): <https://arxiv.org/html/2607.21824v1>
- [esas-ctpp] ESAs, *designate critical ICT third-party providers under DORA* (18 November 2025; summary and list excerpt read): <https://www.esma.europa.eu/press-news/esma-news/european-supervisory-authorities-designate-critical-ict-third-party-providers>
- [psr] FinTech Weekly, *Europe's New Payment Rulebook Is One Vote Away* (2 December 2026; summary read, a secondary source): <https://www.fintechweekly.com/magazine/articles/psd3-psr-final-vote-fraud-liability-timeline-2026>
- [omnibus] European Commission, *AI Omnibus enters into force* (27 July 2026): <https://digital-strategy.ec.europa.eu/en/news/ai-omnibus-enters-force>
- [eidas] Regulation (EU) 2024/1183 (eIDAS 2), Art. 5f(2): <https://eur-lex.europa.eu/eli/reg/2024/1183/oj/eng>
- [ipr] ECB, *Instant Payments Regulation* (page of 20 September 2024; summary and its timeline table read): <https://www.ecb.europa.eu/paym/retail/instant_payments/html/instant_payments_regulation.en.html>

Not opened for this page, and cited only through Purser's own documents that opened them: NIST IR 8214C and its
call (NIST's page returned 503 on 4 December 2026), Apple's and Android's PQ key documentation, Yubico's PQC beta,
the NSA's QKD page, AP2's specification, BSI TR-02102-1 and IR 8610.
