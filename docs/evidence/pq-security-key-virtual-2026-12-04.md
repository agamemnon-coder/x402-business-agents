# A security key's ML-DSA leg, with Chrome's virtual authenticator (4 December 2026)

`npx tsx test/browser/pq-security-key.check.ts --chrome /usr/bin/google-chrome`, run in this repository's sandbox on
4 December 2026. Chrome's DevTools virtual authenticator (CDP `WebAuthn.addVirtualAuthenticator`, ctap2, transport
`usb`) played a USB security key. Asked for attestation `"direct"`, it made ML-DSA credentials (COSE -48, -49 and -50
were each made in a probe the same day) with **packed** attestation. The attestation signature is ES256 (`alg` -7),
made by Chromium's built-in self-signed "Batch Certificate" (`C=US, O=Chromium, OU=Authenticator Attestation`), with
AAGUID `01020304-0506-0708-0102-030405060708`. The ledger was a runner ledger that requires attestation. The MDS BLOBs
were made in the run, signed by a test root, with Chromium's batch certificate listed as the model's root where the
line says so. Test money only; localhost only. A virtual authenticator, not a physical key.

```
info  158.0.8127.36
ok    Chrome's virtual USB key makes ML-DSA-65 with packed attestation (packed, 1 certificate, AAGUID 01020304-0506-0708-0102-030405060708)
ok    an attestation chain not in MDS for the model is refused: the post-quantum key did not verify (the attestation chain is not one the FIDO Metadata Service lists for this model (the chain does not lead to a pinned root): refused)
ok    a model MDS reports REVOKED is refused: the post-quantum key did not verify (the FIDO Metadata Service reports this authenticator REVOKED (since 2026-12-01): refused)
ok    attestation "none" where the company requires one is refused: the post-quantum key did not verify (the security key gave no attestation ("none"), and this company requires one: refused)
ok    bound when the MDS lists Chromium's batch certificate for its AAGUID: post-quantum security key (ML-DSA-65, Chromium virtual security key (test MDS entry), attested)
ok    the leg is active, its attestation on record
ok    Chrome's ML-DSA-65 signature over the terms verifies as the leg's, with Purser's own verifier
all ok
```
