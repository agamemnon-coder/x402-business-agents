# Intel TDX test vectors

Public data only: Intel's root certificate, a TDX quote from a real Intel Sapphire Rapids platform, and Intel-signed
collateral. No private key. Read by `test/attest-tdx.test.ts`; the verifier is `src/attest/tdx.ts`
([docs/security/confidential-engine.md](../../../docs/security/confidential-engine.md)).

| File | What | Source (fetched 4 Dec 2026) |
|---|---|---|
| `Intel_SGX_Provisioning_Certification_RootCA.cer` | Intel SGX Root CA (DER); SHA-256 `44a0196b…74d3` | `https://certificates.trustedservices.intel.com/Intel_SGX_Provisioning_Certification_RootCA.cer` |
| `go-tdx-guest-spr-e4-quote.dat` | A version 4 TDX quote with its QE report and PCK chain (leaf, PCK Platform CA, Intel's root). The project appended a 39-byte note after the quote ("extra bytes(only for testing purpose)"): the quote is the first 4935 bytes, and the whole file is refused as trailing data | google/go-tdx-guest, `testing/testdata/tdx_prod_quote_SPR_E4.dat`, Apache-2.0 |
| `tcb-info-50806f000000.json` | TDX TCB Info v3 for FMSPC 50806f000000, as Intel's PCS served it (`/tdx/certification/v4/tcb`), signed by Intel's TCB Signing key; valid 18 June to 18 July 2023 | google/go-tdx-guest, `testing/testdata/sample_tcbInfo_response` |
| `qe-identity.json` | The TD QE identity (`/tdx/certification/v4/qe/identity`), signed by Intel; valid 8 June to 8 July 2023 | google/go-tdx-guest, `testing/testdata/sample_qeIdentity_response` |
| `tcb-signing-chain.pem` | The TCB-Info-Issuer-Chain header: Intel SGX TCB Signing (to May 2025), Intel's root | google/go-tdx-guest, `testing/test_cases.go` (`tcbInfoIssuerChain`, URL-decoded) |
| `pck-platform-crl.der` | The PCK Platform CA's CRL (two revoked serials), 8 June to 8 July 2023 | google/go-tdx-guest, `testing/testdata/pckcrl` |
| `intel-root-crl.der` | Intel's root CA CRL (none revoked), April 2023 to April 2024 | google/go-tdx-guest, `testing/testdata/rootcrl.der` |

Every signature in these verifies (the tests break each one separately). The quote's platform is below every TCB level
this TCB Info lists, so the real quote ends in `tcb_unsupported`: an honest refusal. An accepted quote, and every
refusal that needs a validly signed quote saying the wrong thing, comes from the generated world in
`test/fakes/tdx.ts`, under a test-only root that is never in the production trust list.
