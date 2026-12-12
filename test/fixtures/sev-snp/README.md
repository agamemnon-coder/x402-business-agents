# SEV-SNP test vectors

Public data only: AMD certificates and attestation reports from real AMD EPYC (Milan) processors. No private key.
Read by `test/attest-sev-snp.test.ts`; the verifier is `src/attest/sevSnp.ts` ([docs/security/confidential-notary.md](../../../docs/security/confidential-notary.md)).

| File | What | Source (fetched 4 Dec 2026) |
|---|---|---|
| `milan-ask-ark.pem` | ASK then ARK, Milan | AMD KDS, `https://kdsintf.amd.com/vcek/v1/Milan/cert_chain` |
| `genoa-ask-ark.pem` | ASK then ARK, Genoa | AMD KDS, `https://kdsintf.amd.com/vcek/v1/Genoa/cert_chain` |
| `milan-asvk-ark.pem` | ASVK then ARK, Milan (the VLEK chain) | AMD KDS, `https://kdsintf.amd.com/vlek/v1/Milan/cert_chain` |
| `milan-vcek-crl.der` | The Milan ARK's CRL (thisUpdate 24 Nov 2026, nextUpdate 9 Jan 2027, nothing revoked; the VLEK chain's ARK is the same key and KDS serves the same bytes) | AMD KDS, `https://kdsintf.amd.com/vcek/v1/Milan/crl` (fetched 12 Dec 2026) |
| `genoa-vcek-crl.der` | The Genoa ARK's CRL (thisUpdate 24 Nov 2026, nextUpdate 9 Jan 2027) | AMD KDS, `https://kdsintf.amd.com/vcek/v1/Genoa/crl` (fetched 12 Dec 2026) |
| `virtee-milan-report.bin`, `virtee-milan-vcek.der` | A report (version 2) and the VCEK of the chip that signed it | the virtee/sev project's `tests/certs_data/report_milan.hex` (decoded from hex) and `vcek_milan.der`, Apache-2.0 |
| `go-sev-guest-milan-report.bin`, `go-sev-guest-milan-vcek.der` | A report (version 2, guest policy with DEBUG allowed) and its VCEK | the google/go-sev-guest project's `verify/testdata/attestation.bin` and `vcek.testcer`, Apache-2.0 |

The ARK's SubjectPublicKeyInfo SHA-256 values pinned in `src/attest/sevSnp.ts` are those of these files.
