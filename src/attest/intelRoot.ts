// Intel's SGX Root CA: the one root a TDX quote's PCK chain and Intel's TCB collateral must end in
// (src/attest/tdx.ts; docs/security/confidential-engine.md). Public data, committed so the verifier needs no network.
//
// Source (fetched 4 Dec 2026): https://certificates.trustedservices.intel.com/Intel_SGX_Provisioning_Certification_RootCA.cer
// (DER; below as PEM). The same certificate ends the PCK chain inside the real quote in test/fixtures/tdx/ and the
// TCB-Info-Issuer-Chain Intel's PCS serves; test/attest-tdx.test.ts holds the three equal and checks both fingerprints.
//
// This is the production trust list: one entry. A test's generated root is never added here; the verifier takes it only
// through its test-only option, and the test asserts its fingerprint is not this one.

export const INTEL_SGX_ROOT_CA_PEM = `-----BEGIN CERTIFICATE-----
MIICjzCCAjSgAwIBAgIUImUM1lqdNInzg7SVUr9QGzknBqwwCgYIKoZIzj0EAwIw
aDEaMBgGA1UEAwwRSW50ZWwgU0dYIFJvb3QgQ0ExGjAYBgNVBAoMEUludGVsIENv
cnBvcmF0aW9uMRQwEgYDVQQHDAtTYW50YSBDbGFyYTELMAkGA1UECAwCQ0ExCzAJ
BgNVBAYTAlVTMB4XDTE4MDUyMTEwNDUxMFoXDTQ5MTIzMTIzNTk1OVowaDEaMBgG
A1UEAwwRSW50ZWwgU0dYIFJvb3QgQ0ExGjAYBgNVBAoMEUludGVsIENvcnBvcmF0
aW9uMRQwEgYDVQQHDAtTYW50YSBDbGFyYTELMAkGA1UECAwCQ0ExCzAJBgNVBAYT
AlVTMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEC6nEwMDIYZOj/iPWsCzaEKi7
1OiOSLRFhWGjbnBVJfVnkY4u3IjkDYYL0MxO4mqsyYjlBalTVYxFP2sJBK5zlKOB
uzCBuDAfBgNVHSMEGDAWgBQiZQzWWp00ifODtJVSv1AbOScGrDBSBgNVHR8ESzBJ
MEegRaBDhkFodHRwczovL2NlcnRpZmljYXRlcy50cnVzdGVkc2VydmljZXMuaW50
ZWwuY29tL0ludGVsU0dYUm9vdENBLmRlcjAdBgNVHQ4EFgQUImUM1lqdNInzg7SV
Ur9QGzknBqwwDgYDVR0PAQH/BAQDAgEGMBIGA1UdEwEB/wQIMAYBAf8CAQEwCgYI
KoZIzj0EAwIDSQAwRgIhAOW/5QkR+S9CiSDcNoowLuPRLsWGf/Yi7GSX94BgwTwg
AiEA4J0lrHoMs+Xo5o/sX6O9QWxHRAvZUGOdRQ7cvqRXaqI=
-----END CERTIFICATE-----
`;

/** SHA-256 of the certificate's DER: 44:A0:19:6B:...:74:D3, as `openssl x509 -fingerprint -sha256` prints it. */
export const INTEL_SGX_ROOT_CERT_SHA256 = "44a0196b2b99f889b8e149e95b807a350e7424964399e885a7cbb8ccfab674d3";

/** SHA-256 of its SubjectPublicKeyInfo (DER): what the verifier pins (a re-issued root with the same key still verifies). */
export const INTEL_SGX_ROOT_SPKI_SHA256 = "a0af031289f5d5d4132f9186068a7fc13628633ba235777472e29b6b6c67a49e";

/** The production trust list for TDX quotes and Intel's TCB collateral: Intel's root, and nothing else. */
export const INTEL_ROOT_SPKI_SHA256S: readonly string[] = [INTEL_SGX_ROOT_SPKI_SHA256];
