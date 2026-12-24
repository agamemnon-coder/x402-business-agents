# Cryptography checks: official vectors, conformance cases and properties

| File | What it holds |
|---|---|
| `ecdsa-vectors`, `eddsa-rsa-vectors`, `aead-vectors` | C2SP Wycheproof (ES256, Ed25519, RSA, AES-GCM, HKDF, HMAC, X25519) through the product's own functions |
| `mldsa-implementations` | NIST ACVP and Wycheproof ML-DSA-87, and each implementation's signatures through the others |
| `webauthn-conformance` | FIDO-style passkey ceremonies, each negative case one change from a good one |
| `canonical-properties` | canonical JSON: RFC 8785 numbers and key order, one text for one value |
| `sealing-properties` | sealed values open only for their own company, place and purpose; changes and cuts are refused |
| `pq-leg-module-missing` | the approval page when the post-quantum module does not start: nothing is sent |
| `provenance` | the vector files are the published ones, by SHA-256 |

```sh
npx vitest run test/crypto-check
cd hardware/purser-key/firmware && cargo test --locked -p purser-key-core --features ml-dsa-87 --test mldsa_vectors
bash formal/crypto-check/run.sh                  # the TLA+ model and its planted bugs
node scripts/crypto-check/pq-phone-bench.mjs     # speed in a slowed Chromium: an emulation, not a phone
```

The vectors are C2SP Wycheproof's, unmodified, Apache-2.0; source, commit and SHA-256 are in
[vectors/provenance.json](vectors/provenance.json). Keys in these tests are made for them. No network.
