# The confidential engine: a measured engine on AMD SEV-SNP or Intel TDX

**Status, 4 Dec 2026.** Built and tested: an Intel TDX quote verifier beside the SEV-SNP one (`src/attest/tdx.ts`), the
engine image manifest signed with the code transparency key (`src/attest/engineManifest.ts`), the release check
(`src/attest/engineRelease.ts`), the per-company mode and its ledger (`src/policy/measuredEngine.ts`,
`src/policy/measuredEngineRelease.ts`), and the execution guard's check (`src/policy/approvals.ts` `beginExecution`).
**Off for every company by default.** No engine runs in a confidential VM yet: no CVM has been rented, no engine image is
built reproducibly, and no engine manifest is signed. Test money only.

Related: [confidential-notary.md](confidential-notary.md) (the SEV-SNP verifier, the notary in a CVM),
[code-transparency.md](code-transparency.md) (the key that signs the manifest), [approval-notary.md](approval-notary.md).

## What it is for

The engine is the code that moves money once the CFO's passkey has signed the exact terms. Purser's guard already
refuses any payment whose terms hash, passkey signature or window does not check (invariants 1 and 2). What those checks
cannot stop is **whoever runs the machine the engine runs on**: a cloud host operator (the provider's staff, its
hypervisor, anyone who takes over the host) can read the engine's memory, take its keys and credentials, and change its
code while it runs, so the guard's own checks are only as good as the host.

The measured engine moves that trust from the host to the CPU vendor and the reviewed code:

1. The engine image is built reproducibly; its launch measurements (SEV-SNP `MEASUREMENT`; TDX `MRTD` and `RTMR0`-`RTMR3`)
   are written into an **engine manifest** for the reviewed commit on `main`, signed with the code transparency key
   (Ed25519 + ML-DSA-65, both must verify; ML-DSA context `purser.engine-image-manifest/v1`).
2. The engine runs in a confidential VM and makes its execution key inside it.
3. For each payment, Purser issues a fresh 32-byte nonce bound to the payment's terms hash (`issueEngineChallenge`).
4. The engine answers with an attestation whose report data binds the nonce, the terms and its key:
   `REPORT_DATA = SHA-256("purser/engine-release/v1" || 0x00 || terms_sha256 || nonce || 0x00 || algorithm || 0x00 ||
   public key) || nonce` (`engineReportData`).
5. Purser Cloud (and each notary, before it co-signs) checks it (`verifyEngineAttestation`) and records the release
   (`releaseToEngine`). The execution guard runs the payment only on a release for exactly its terms hash, at most ten
   minutes old, used once (`measuredEngineRefusal`).

## What the release refuses (each tested)

`test/measured-engine.test.ts`, for SEV-SNP and for TDX:

| Refusal | Code | How |
|---|---|---|
| A stale attestation | `stale_attestation` | Presented more than five minutes after its nonce was issued, or carrying an older nonce than the one issued |
| A replayed nonce | `replayed_nonce` | Every presentation, accepted or refused, uses its nonce up; the same attestation twice is refused |
| Measurements not in the manifest | `measurement_not_in_manifest` | SNP `MEASUREMENT`, or TDX `MRTD` with all four RTMRs, must be an image in the signed manifest |
| A debug-enabled VM | `debug_enabled` | SNP guest policy bit 19; TDX `TDATTRIBUTES` bits 7:0 (any TUD bit) |
| A downgraded TCB | `tcb_downgraded`, `tcb_out_of_date`, `tcb_revoked` | Below the company's floor (SNP minimum TCB; TDX minimum `tcbEvaluationDataNumber`), below the highest TCB this company's engines have shown before, or out of date or revoked by Intel's TCB Info |
| A manifest the code key did not sign | `manifest_unverified` | Another key, the code manifest's ML-DSA context, a changed image list, a rollback to an older sequence, or a look-alike object |
| Another payment, or another key | `unknown_nonce`, `report_data_mismatch`, `terms_changed` | The nonce is this proposal's; the report binds this key and these terms; one cent changed after the nonce, and it is refused |
| Without a release | the guard: `measured engine: …` | A wait, not a block (like the second channel): the payment stays approved until an engine attests |

A payment that moves no money out (a policy change, a payee change: `NO_MONEY_OUT_KINDS`) needs no release, so the
company can always turn the mode off.

**The policy key.** `engine.measured`: `on` or off (anything else). Turning it on tightens; turning it off is a loosening
(`src/policy/loosens.ts`, through `src/policy/measuredEngineRule.ts`), proposed on the runner and signed with the CFO's
passkey like any loosening.

## The Intel TDX verifier (`src/attest/tdx.ts`)

The same interface as the SEV-SNP verifier: `verifyTdxQuote(quote, collateral, { now })` decides whether a quote is
authentic and what TCB it shows; `checkTdxPolicy(verified, policy)` whether what ran is what Purser pins. Both throw
`AttestError` with a code. Sources, read 4 Dec 2026:

- Intel, *Intel TDX DCAP: Quote Generation Library and Quote Verification Library*, Rev 0.9
  ([PDF](https://download.01.org/intel-sgx/latest/dcap-latest/linux/docs/Intel_TDX_DCAP_Quoting_Library_API.pdf)):
  Appendix A.3, the version 4 quote format (header, TD Quote Body, ECDSA P-256 signature data, QE report certification
  data, PCK chain); A.3.4, TD attributes; section 2.3.2, the extended TD checks a verifier must make itself.
- Intel, *SGX and TDX PCS API v4* ([documentation](https://api.portal.trustedservices.intel.com/content/documentation.html)):
  TDX TCB Info v3 and the TD QE identity, each signed by the TCB Signing certificate over the exact bytes of its JSON
  object; the TCB level algorithm; the TCB statuses.
- Intel, *SGX PCK Certificate and CRL Profile Specification* 1.4
  ([PDF](https://download.01.org/intel-sgx/latest/dcap-latest/linux/docs/SGX_PCK_Certificate_CRL_Spec-1.4.pdf)): the
  SGX extensions of a PCK certificate (FMSPC, PCE-ID, the SGX TCB components, PCESVN).

| Check | Refusal code |
|---|---|
| Version 4, attestation key type 2 (ECDSA P-256), TEE type 0x81, Intel's QE vendor id, every length exact, no trailing bytes | `bad_quote`, `unsupported_version`, `bad_signature_algorithm` |
| The PCK chain (leaf, PCK CA, root) ends in Intel's SGX Root CA, pinned by the SHA-256 of its public key; each link ECDSA P-256, signed by the next, valid now | `untrusted_root`, `bad_chain`, `certificate_not_valid_now` |
| The root CA CRL and the PCK CA CRL: signed by their CAs, current, not listing the PCK CA or the PCK certificate; required by default | `pck_revoked`, `collateral_missing`, `collateral_expired`, `bad_collateral` |
| The PCK signed the QE report; the QE report binds SHA-256(attestation key ‖ QE authentication data) | `bad_qe_report_signature`, `qe_binding_mismatch` |
| The attestation key signed the header and the TD body | `bad_quote_signature` |
| The QE identity and the TCB Info: signed by Intel's TCB Signing certificate (chained to the same root), current; the QE is Intel's TD QE (MRSIGNER, ISVPRODID, masked MISCSELECT and ATTRIBUTES); the TCB Info is for this FMSPC and PCE-ID; the TDX module is the one it names | `bad_collateral`, `collateral_expired`, `qe_identity_mismatch`, `tdx_module_mismatch` |
| The TCB level the PCK's SGX components and PCESVN and the quote's `TEE_TCB_SVN` reach | `tcb_unsupported` |
| Policy: no TUD bit (debug), no reserved security bit, `SEPT_VE_DISABLE` when required, a pinned `MRTD` with `RTMR0-3`, the configuration ids when set, a TCB status the policy accepts (never OutOfDate, never Revoked), recent enough collateral | `debug_enabled`, `td_attributes_mismatch`, `measurement_mismatch`, `td_config_mismatch`, `tcb_out_of_date`, `tcb_revoked`, `tcb_status_not_accepted`, `tcb_too_old`, `bad_policy` |

**Intel's root.** Committed in `src/attest/intelRoot.ts` as fetched from
`https://certificates.trustedservices.intel.com/Intel_SGX_Provisioning_Certification_RootCA.cer` (SHA-256 of the
certificate `44a0196b…74d3`, of its public key `a0af0312…a49e`). The production trust list holds that one key.
`test/attest-tdx.test.ts` checks both fingerprints and that the same certificate ends the real quote's PCK chain and
Intel's TCB Signing chain.

**Test vectors.** `test/fixtures/tdx/` (its README names each source): a real version 4 quote from an Intel Sapphire
Rapids platform with its PCK chain, and Intel-signed TCB Info, QE identity and CRLs from June 2023, from the
google/go-tdx-guest project (Apache-2.0). Every signature in them verifies, and each is broken separately in the tests.
That platform's TCB is below every level its TCB Info lists, so the real quote ends in `tcb_unsupported`, an honest
refusal. **No genuine quote that passes was available**: the accepted path and every refusal that needs a validly
signed quote saying the wrong thing use a generated chain in `test/fakes/tdx.ts` under a **test-only root** ("Purser
TEST root, not Intel"), made at run time. It is never in the production trust list: the verifier takes it only through
its `testOnlyRootSpkiSha256` option, and the test asserts it is not Intel's.

**Not built in the TDX verifier.** Quote version 5 (TDX 1.5's body descriptor) is refused (`unsupported_version`), not
misread. TCB Info's `tdxModuleIdentities` are not evaluated: a quote whose `TEE_TCB_SVN[1]` differs from the selected
level's is refused. The PCK Processor CA (`ca=processor`) works the same way but has no vector here.

## What this protects against, and what it does not

**It protects against the cloud host operator.** The provider's staff and hypervisor, and anyone who takes over the host,
cannot read or change the engine's memory (the CPU encrypts it and protects its integrity), cannot take the execution key
made inside it, and cannot run a changed engine and still get a payment released: a changed image has other measurements,
which no signed manifest lists. A debuggable VM, an old firmware or microcode, or collateral rolled back to before a fix
is refused. A captured attestation cannot be replayed: each answers one nonce, once, for one terms hash.

**It does not protect against:**

- **Bugs in the measured code.** The measurement proves which code ran, not that the code is right. A flaw in the reviewed
  engine is measured too. The money path's own checks (the passkey signature over the terms, the hash re-check, the
  request id) still decide; this adds who may run them.
- **Side channels and CPU flaws.** SEV-SNP and TDX have both had them (for SEV: CacheWarp, CVE-2023-20592, and earlier
  SEVered and CipherLeaks; for TDX, Intel's own advisories list fixes by TCB level). Each is fixed by firmware and
  microcode, which is why the policy has a TCB floor and a high-water mark, and why the owner raises the floor after
  each vendor bulletin. SMT widens this surface; the SNP policy can refuse it (`refuseSmt`).
- **The CPU vendor.** AMD and Intel's firmware, secure processors and root keys are trusted. A flaw or a compelled key
  at the vendor breaks the chain.
- **Availability.** The host can stop the VM. A stopped engine pays nothing; it does not pay wrongly.
- **The quantum future.** Both chains are classical (AMD: RSA-4096 and ECDSA P-384; Intel: ECDSA P-256). The engine
  manifest's signature is hybrid (Ed25519 + ML-DSA-65), the attestation is not; once a large quantum computer exists, a
  forged attestation could earn a release. On the Crypto Steward's "waiting on outside party" list until the vendors
  publish post-quantum endorsement chains ([post-quantum.md](post-quantum.md)).
- **Purser Cloud itself, while the release runs there.** The release decision is the control plane's; the notaries
  check the same attestation independently (`verifyEngineAttestation` is pure and offline) so one compromised control
  plane alone cannot release a payment that needs a notary.

## What the owner must run

A confidential VM at a provider that offers AMD SEV-SNP or Intel TDX, with attestation reachable from inside the guest.
Checked 4 Dec 2026 (provider pages; prices are list prices on those pages, not a record of Purser's own costs):

| Provider | Technology | Where | Cost on the provider's page |
|---|---|---|---|
| Google Cloud, Confidential VM ([pricing](https://cloud.google.com/confidential-computing/confidential-vm/pricing), [configurations](https://docs.cloud.google.com/confidential-computing/confidential-vm/docs/supported-configurations)) | AMD SEV-SNP on N2D; Intel TDX on C3 (and C4) | europe-west3, europe-west4 among others | A surcharge on the VM: SEV-SNP USD 0.0027502 per vCPU-hour (and 0.0003686 per GiB-hour); TDX USD 0.0033982 per vCPU-hour, on demand. For an n2d-standard-2 (2 vCPU, 8 GiB; about USD 0.093 an hour in europe-west4 on a third-party price list, gcloud-compute.com) the SEV-SNP surcharge adds about USD 0.0085 an hour: roughly USD 75 a month in all, before disks and network |
| AWS EC2 ([AMD SEV-SNP](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/sev-snp.html)) | AMD SEV-SNP on m6a, c6a, r6a | Shared tenancy: US East (Ohio), Europe (Ireland), signed by a VLEK; Dedicated Hosts: any commercial Region, the chip's VCEK | AWS states no additional charge for SEV-SNP on Dedicated Hosts (the host itself is billed); see the page for shared tenancy |
| Microsoft Azure ([confidential VMs](https://learn.microsoft.com/azure/confidential-computing/confidential-vm-overview)) | AMD SEV-SNP on DCasv5/ECasv5; Intel TDX on DCesv5/ECesv5 | Azure's region list for each size (not checked here) | DC4as_v5 (4 vCPU) from about USD 0.11 to 0.25 an hour by region (a third-party list, azurehub.org); Azure's own calculator for the region |
| IONOS Cloud ([attest a Confidential VM](https://docs.ionos.com/cloud/compute-services/confidential-computing-vm/api-how-tos/attest-confidential-vm)) | AMD SEV-SNP | Germany | IONOS's price list |

**Recommendation (an owner decision).** The same as for the notary: an EU provider with measured direct boot, so the
pinned measurement is the engine image's own (IONOS); Google Cloud in europe-west4 as the fallback, with its vTPM's
measured boot checked as well (Google's SEV-SNP launch measurement covers its firmware, not the kernel). On TDX, the
RTMRs carry the kernel and command line, so `RTMR0-2` must be pinned from the image's reproducible build.

**Owner steps.**

1. Make the engine image build reproducibly and compute its measurements (`sev-snp-measure` for SEV-SNP; the TD's MRTD
   and RTMRs from the TDVF and the image for TDX).
2. Sign an engine manifest for the reviewed commit with the code transparency key (`signEngineManifest`; the key must be
   made and committed first, [code-transparency.md](code-transparency.md#owner-steps)) and commit it.
3. Rent the CVM; set the company's platform floors (SNP products and minimum TCB from AMD's current bulletin; TDX
   minimum `tcbEvaluationDataNumber` from Intel's current TCB recovery).
4. Turn `engine.measured` on for the company (a tightening; turning it off again is signed with Face ID).

## Not done

- The engine does not run in a CVM. Purser Cloud's engine is a Durable Object; the measured engine is a separate engine
  host in a confidential VM, which is not built. The release decision, its ledger and the guard's check are; the route
  that brokers the engine's attestation, the key release to the CVM (the bank credential handed only to an attested
  instance), and the notaries' call to `verifyEngineAttestation` before they co-sign are not.
- No CLI signs an engine manifest yet (`signEngineManifest` is the function); no committed manifest exists.
- AMD's CRLs are still not checked on the SEV-SNP side (Intel's are, on the TDX side).
- `scripts/cbom.ts` does not yet name the `purser.engine-image-manifest/v1` context.
