# The approval notary in a confidential VM

**Status, 4 Dec 2026.** The verifier is built and tested: `src/attest/` parses and verifies an AMD SEV-SNP attestation
report and decides whether Purser accepts the notary's key (`verifyNotaryAttestation`, `acceptNotaryCoSignature`).
The notary itself (`notary/`, branch `approval-notary`) still runs on an ordinary VPS and is not changed here; this
page is the hand-off. Intel TDX: the verifier is built since (`src/attest/tdx.ts`, below). No CVM has been rented and no real notary report exists
yet; the tests use AMD's real certificates, two real reports from Milan chips, and a generated AMD hierarchy.
The engine can now be measured the same way: [confidential-engine.md](confidential-engine.md).

## Why

The notary co-signs approvals. On a VPS, whoever runs the host (the provider, its hypervisor, anyone who takes it
over) can read the VM's memory and disk, so can take the notary's key and co-sign anything. In a confidential VM the
memory is encrypted and integrity-protected against the host by the CPU, and the CPU's secure processor signs a
report of what was launched. The design:

1. The notary image is built reproducibly (kernel, initrd, command line, firmware) and its **launch measurement**
   computed from the build (e.g. with `sev-snp-measure`); that hex is pinned in Purser's configuration.
2. At boot, inside the CVM, the notary generates its key in memory. It never leaves the CVM and is never written in
   the clear (to survive a restart, seal it with the SNP derived key, `MSG_KEY_REQ`, bound to the measurement; or make a
   new one each boot and attest again).
3. It asks the secure processor for a report whose `REPORT_DATA` binds the key:
   `SHA-256("purser/notary-key/v1" || 0x00 || algorithm || 0x00 || public key) || nonce` (`notaryReportData()`), the
   nonce 32 bytes Purser chose for a fresh attestation, or zeros for the one published at boot.
4. It publishes `{ kind: "sev-snp", product, report, chain: { ark, ask, leaf }, key: { algorithm, publicKey } }`, the
   chain from the extended report's certificate table or AMD's KDS (`https://kdsintf.amd.com/vcek/v1/<product>/...`).
5. Purser calls `verifyNotaryAttestation(attestation, policy, now)` once per notary boot. Only on `{ ok: true, key }`
   does it hold a `TrustedNotaryKey`, and `acceptNotaryCoSignature(key, message, signature)` accepts a co-signature
   only under that object: a look-alike with the same fields is refused (`untrusted_key`).

This is "key bound by attestation": the key is born inside and its public half is vouched for by the report. The other
pattern, "key released after attestation" (a key broker or the company's KMS releases a wrapped key only to a report
that meets a policy), uses the same verifier on the broker's side.

## What the verifier checks (`src/attest/sevSnp.ts`, `src/attest/notary.ts`)

From the SEV-SNP Firmware ABI (AMD 56860, `ATTESTATION_REPORT`) and the VCEK certificate and KDS interface
specification (AMD 57230):

| Check | Refusal code |
|---|---|
| 1184 bytes, version 2 to 5, R and S fit P-384, reserved bytes zero | `bad_report`, `unsupported_version` |
| Signature algorithm 1 (ECDSA P-384 with SHA-384) | `bad_signature_algorithm` |
| The ARK is AMD's for the product: SHA-256 of its public key pinned (Milan, Genoa, as KDS served them on 4 Dec 2026), self-signed, RSA-4096, RSASSA-PSS | `untrusted_root`, `bad_chain` |
| ARK signed the ASK (or the ASVK for a VLEK), that signed the VCEK (or VLEK); each RSASSA-PSS, each valid now; the leaf is P-384 | `bad_chain`, `certificate_not_valid_now` |
| The ARK's CRL (AMD 57230, `/vcek/v1/<product>/crl`, DER) is required with the chain: issued by this ARK (issuer = its subject, byte for byte), RSASSA-PSS SHA-384 under the ARK, current (`thisUpdate` passed, `nextUpdate` present and not passed); the ASK or ASVK's serial is not on it. Since 12 Dec 2026 (P02-023, P05-033) | `collateral_missing`, `bad_collateral`, `collateral_expired`, `certificate_revoked` |
| The report's signing key field matches the certificate: a VCEK names a chip (hwID), a VLEK a cloud (csp_id) | `endorsement_mismatch` |
| VCEK: hwID = `CHIP_ID` (a masked chip id is refused); its TCB extensions = `REPORTED_TCB`; the product name | `chip_mismatch`, `tcb_mismatch`, `unsupported_product` |
| The report's ECDSA P-384 signature over bytes 0x000-0x29F, under the VCEK/VLEK | `bad_report_signature` |
| Policy: no DEBUG, no migration agent, the VMPL (default 0), a **pinned measurement**, minimum TCB, guest SVN and ABI, HOST_DATA if set, SMT if refused | `debug_enabled`, `migration_agent`, `vmpl_mismatch`, `measurement_mismatch`, `tcb_too_old`, `guest_svn_too_old`, `abi_too_old`, `host_data_mismatch`, `smt_enabled` |
| `REPORT_DATA` binds this public key (and the nonce asked) | `report_data_mismatch` |

The CRL comes with the chain (`AmdCertChain.crl`): whoever hands in the attestation fetches it from AMD's KDS, and
the verifier still fetches nothing. A chain without it, or with one past its
`nextUpdate`, is refused, as the TDX verifier refuses without the PCK CRL. Not checked yet: the ID block and author key, and
Turin (5th generation), whose TCB layout differs: a Turin report is refused, not misread.

## Where to run it in the EU

Checked 4 Dec 2026:

| Provider | What | EU locations | Attestation and measurement |
|---|---|---|---|
| **IONOS Cloud** (Germany) | Confidential VM, AMD SEV-SNP ([attest a Confidential VM](https://docs.ionos.com/cloud/compute-services/confidential-computing-vm/api-how-tos/attest-confidential-vm)) | German data centres | Report verified outside the VM before key release, with the SNPGuard toolchain: the kernel and initrd are measured, so a pinned measurement covers the notary's own image |
| Google Cloud | Confidential VM, AMD SEV-SNP on N2D (Milan) ([supported configurations](https://docs.cloud.google.com/confidential-computing/confidential-vm/docs/supported-configurations)) | europe-west3 (Frankfurt), europe-west4 (Netherlands) | The launch measurement covers Google's firmware; the kernel and disk are measured by the vTPM, a second check Purser would add |
| Google Cloud | Intel TDX on C3 and C4 (same page) | C3: europe-west3, -west4, -west9; C4: europe-west1, -west3, -west4 | TDX quote (below: designed, not built) |
| AWS | EC2 with AMD SEV-SNP, m6a/c6a/r6a ([AMD SEV-SNP for EC2](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/sev-snp.html)) | Shared tenancy: Europe (Ireland), signed by a **VLEK**; Dedicated Hosts: any commercial Region, signed by the chip's **VCEK** | The measurement covers AWS's OVMF; the verifier accepts VLEK (`endorsements: ["vcek","vlek"]`) |
| STACKIT (Germany) | Confidential Server, AMD SEV ([product page](https://stackit.com/en/products/confidential/stackit-confidential-server)) | German data centres | Not checked here which SEV generation and report access it gives |

**Recommendation (an owner decision):** IONOS Confidential VM first: an EU provider under EU jurisdiction, SEV-SNP
with measured direct boot, so the pinned measurement is the notary image's own and the verifier here is all Purser
needs. Google Cloud N2D in europe-west4 is the fallback; it needs the vTPM's measured boot checked as well before the
measurement means "the notary image".

## What a CVM protects, and what it does not

It protects the notary's key and memory against the **host**: the provider's staff and hypervisor, and anyone who
takes over the host. A tampered image does not get its key accepted, because its measurement is not pinned.

It does **not** protect against:

- **side channels and CPU flaws**: SEV and SEV-SNP have a history of them (CacheWarp, CVE-2023-20592; earlier SEV
  attacks such as SEVered and CipherLeaks); each is fixed by firmware and microcode, which is why the policy pins a
  minimum TCB and the owner raises it after each AMD security bulletin;
- **AMD itself** (or Intel for TDX): the firmware, the secure processor and the root key are trusted; a flaw or a
  compelled key at the vendor breaks the chain;
- **the notary's own code**: a bug in the measured image is measured too;
- **availability**: the host can still stop the VM; a stopped notary co-signs nothing, it does not co-sign wrongly;
- **the quantum future**: the chain is classical, RSA-4096 (RSASSA-PSS) and ECDSA P-384. It is checked when the key is
  accepted, so a quantum computer later cannot change what was accepted then; but once one exists, a forged report
  could get a rogue key accepted. Both are in the [CBOM](cbom.cdx.json) and the Crypto Steward lists them (owner: the
  platform, AMD) until AMD publishes a post-quantum endorsement chain ([post-quantum.md](post-quantum.md)).

## Intel TDX (built since: [confidential-engine.md](confidential-engine.md))

4 Dec 2026, later: the TDX verifier below is built (`src/attest/tdx.ts`), with the same interface as the SEV-SNP one,
Intel's root pinned and the collateral (TCB Info, QE identity, CRLs) checked; the notary's own TDX path is not wired.
The design as first written:

A TDX quote (version 4 or 5) carries a TD report (`MRTD`, `RTMR0-3`, `REPORTDATA`) signed by the Quoting Enclave's
attestation key (ECDSA P-256); the QE's own report is signed by the platform's PCK, whose certificate chains to Intel's
SGX Root CA. A verifier must also fetch and check Intel's collateral (TCB info and QE identity, signed by Intel's TCB
signing key, and the CRLs) from Intel's PCS and decide on the TCB status (`UpToDate`, `SWHardeningNeeded`, ...). The
policy maps one to one: pinned `MRTD` and `RTMR` values for the measurement, `REPORTDATA` with the same binding as
above. Not built because the collateral handling is the larger half and nothing in Purser runs on TDX yet.

## Hand-off to the notary branch

- Do not import `src/attest/` from `notary/`: the notary only produces the attestation; Purser verifies it.
- The notary exposes `GET /attestation` (the bundle above, at boot) and `POST /attestation {nonce}` (a fresh report
  with that nonce) and computes `REPORT_DATA` exactly as `notaryReportData()`.
- Purser's side: the pinned measurements, minimum TCB and accepted products go in configuration; the approval path
  accepts the notary's co-signature only through `acceptNotaryCoSignature` with the `TrustedNotaryKey` from the latest
  verified attestation, and asks again with a nonce when the notary restarts.
- Owner steps: choose the provider (above); make the image build reproducible and publish its measurement; rent the
  CVM; set the minimum TCB from AMD's current bulletin.

## Tests and vectors

`test/attest-sev-snp.test.ts`, offline. Real vectors in `test/fixtures/sev-snp/` (its README names each source): AMD's
Milan and Genoa ASK/ARK chains and the Milan ASVK chain from AMD's KDS, and the Milan and Genoa ARKs' CRLs (fetched
12 Dec 2026; the Genoa CRL is refused for the Milan ARK); a version-2 report and VCEK from the virtee/sev
project and another from google/go-sev-guest (whose guest policy allows DEBUG: authentic, and refused by the policy).
Every refusal that needs a correctly signed report saying the wrong thing uses a generated hierarchy with AMD's layout
and extensions (`test/fakes/sevSnp.ts`, keys made at run time).
