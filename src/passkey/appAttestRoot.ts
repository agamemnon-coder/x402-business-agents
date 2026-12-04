// Apple's App Attest root certificate: the one trust anchor of an app-enclave leg's binding (src/passkey/appAttest.ts,
// docs/security/app-enclave.md). A public certificate, committed as Apple publishes it:
//
//   https://www.apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem
//   (linked from https://www.apple.com/certificateauthority/private/ as "Apple App Attestation Root CA"; downloaded
//   4 Dec 2026). Subject CN = Apple App Attestation Root CA, O = Apple Inc., ST = California; ECDSA P-384; valid
//   18 Mar 2020 to 15 Mar 2045; SHA-256 fingerprint of the DER below APPLE_APP_ATTEST_ROOT_SHA256.
//
// test/app-enclave-leg.test.ts holds the PEM to that fingerprint, and verifies Apple's own sample attestation (Apple's
// "Attestation Object Validation Guide") against it, so a changed byte here fails the tests. Production trusts this
// root and nothing else: a test root is passed to the verifier by the tests only (AppAttestPolicy.roots).

export const APPLE_APP_ATTEST_ROOT_PEM = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----
`;

/** SHA-256 of the root's DER, as `openssl x509 -fingerprint -sha256` prints it (colons removed, lowercase). */
export const APPLE_APP_ATTEST_ROOT_SHA256 = "1cb9823ba28ba6ad2d33a006941de2ae4f513ef1d4e831b9f7e0fa7b6242c932";

/** The production trust list: Apple's root, nothing else. */
export const APP_ATTEST_PRODUCTION_ROOTS: readonly string[] = [APPLE_APP_ATTEST_ROOT_PEM];
