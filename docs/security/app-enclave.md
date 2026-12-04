# The app-enclave leg: the post-quantum key in the phone's Secure Enclave

Purser's iOS app (to be built by the owner) holds the post-quantum leg of an approval in Apple hardware: an ML-DSA-65
key made in the Secure Enclave, usable only after Face ID or Touch ID of the person currently enrolled, and bound to the
person's hardware passkey through Apple App Attest. The server side, its tests and a Swift reference are in this
repository; the app itself is not. Test money only.

**What it does not change.** It is one more kind of the post-quantum leg ([pq-passkey.md](pq-passkey.md),
`src/passkey/pqLeg.ts`), with the same rules: above the CFO's limit an approval needs both the passkey's signature and
the bound leg's over the same challenge, SHA-256("purser/approve/v1" || terms_sha256); either alone is refused; the
execution guard re-verifies the stored ML-DSA signature over the exact terms before any transfer, with no path of its
own for this kind (invariants 1 and 2, [assurance.md](../assurance.md)).

## What Apple and Android actually ship (read on 4 December 2026)

### Apple: yes, ML-DSA in the Secure Enclave, iOS 26

| What | Apple's documentation says | Source |
|---|---|---|
| ML-DSA in CryptoKit | `MLDSA65.PrivateKey` and `MLDSA65.PublicKey`, iOS / iPadOS / macOS / tvOS / visionOS / watchOS 26.0 and later; `MLDSA87` is named beside it (the quantum-secure workflows article; its own pages not read here) | [MLDSA65.PrivateKey](https://developer.apple.com/documentation/cryptokit/mldsa65/privatekey), [MLDSA65.PublicKey](https://developer.apple.com/documentation/cryptokit/mldsa65/publickey) |
| ML-DSA in the Secure Enclave | `SecureEnclave.MLDSA65` and `SecureEnclave.MLDSA87`, each with a `PrivateKey`, iOS 26.0 and later | [SecureEnclave](https://developer.apple.com/documentation/cryptokit/secureenclave), [SecureEnclave.MLDSA65](https://developer.apple.com/documentation/cryptokit/secureenclave/mldsa65) |
| Its API | `init(accessControl: SecAccessControl, authenticationContext: LAContext?)`, `init(dataRepresentation:authenticationContext:)`, `dataRepresentation`, `publicKey: MLDSA65.PublicKey`, `signature(for:) throws -> Data`, `signature(for:context:)` | [SecureEnclave.MLDSA65.PrivateKey](https://developer.apple.com/documentation/cryptokit/secureenclave/mldsa65/privatekey) |
| Access control | the initializer takes a `SecAccessControl`; its default is `SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, [], nil)` (no biometry) | [init(accessControl:authenticationContext:)](https://developer.apple.com/documentation/cryptokit/secureenclave/mldsa65/privatekey/init(accesscontrol:authenticationcontext:)) |
| Biometry flag | `.biometryCurrentSet`: "The item is invalidated if fingers are added or removed for Touch ID, or if the user re-enrolls for Face ID" | [biometryCurrentSet](https://developer.apple.com/documentation/security/secaccesscontrolcreateflags/biometrycurrentset) |
| Public key format | `MLDSA65.PublicKey.rawRepresentation`: "the FIPS 204 standard serialization format" | [rawRepresentation](https://developer.apple.com/documentation/cryptokit/mldsa65/publickey/rawrepresentation) |
| ML-KEM | `MLKEM768`, `MLKEM1024`, and `SecureEnclave.MLKEM768` / `.MLKEM1024`, iOS 26; HPKE suite `XWingMLKEM768X25519_SHA256_AES_GCM_256` | [SecureEnclave.MLKEM768](https://developer.apple.com/documentation/cryptokit/secureenclave/mlkem768), [HPKE.Ciphersuite](https://developer.apple.com/documentation/cryptokit/hpke/ciphersuite), [quantum-secure workflows](https://developer.apple.com/documentation/cryptokit/enhancing-your-app-s-privacy-and-security-with-quantum-secure-workflows) |

What the documentation does **not** say, and the owner must check on a device before relying on it:

- **The signature's exact form.** The page for `signature(for:)` says only "Generates a MLDSA65 signature". It does
  not state pure ML-DSA, the empty context, or the 3309-byte FIPS 204 encoding. The server verifies exactly that (as RFC
  9964 has it for every ML-DSA passkey here). If Apple's form differs, the binding fails closed: the server verifies the
  leg's binding signature before it binds anything.
- **That `.biometryCurrentSet` is enforced at every ML-DSA signature.** The initializer accepts the access control, as
  it does for P-256 keys. Nowhere does it say biometry is checked per signature for this key type. The leg also says
  `purser-uv: secure-enclave` in what it signs. That is the app's claim, not a hardware proof (see the limits).
- An older Security-framework article, ["Protecting keys with the Secure Enclave"](https://developer.apple.com/documentation/security/protecting-keys-with-the-secure-enclave),
  still says the Secure Enclave "works only with NIST P-256 elliptic curve keys". That holds for the `SecKey` path. The
  CryptoKit pages above are newer and list ML-DSA and ML-KEM in the Secure Enclave from iOS 26.

### Apple App Attest: how the server checks the app

Read from [Validating apps that connect to your server](https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server)
and the [Attestation Object Validation Guide](https://developer.apple.com/documentation/devicecheck/attestation-object-validation-guide),
4 December 2026. The app calls `DCAppAttestService.generateKey()`, `attestKey(_:clientDataHash:)` once, and
`generateAssertion(_:clientDataHash:)` per request ([DCAppAttestService](https://developer.apple.com/documentation/devicecheck/dcappattestservice)).
`src/passkey/appAttest.ts` makes Apple's checks in Apple's order:

- the x5c chain reaches Apple's App Attest root;
- the nonce in the credential certificate's extension 1.2.840.113635.100.8.2 equals SHA-256(authData || clientDataHash);
- the key id is the hash of the attested key;
- the RP ID is the hash of the App ID;
- the counter is 0;
- the aaguid matches the environment the policy requires;
- the credentialId is the key id;
- the extensions are read.

For each assertion it checks the signature over SHA-256(authenticatorData || SHA-256(clientData)), the App ID and a
counter that increases.

- **The root** is committed as Apple publishes it ([Apple_App_Attestation_Root_CA.pem](https://www.apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem),
  linked from [apple.com/certificateauthority/private](https://www.apple.com/certificateauthority/private/)):
  `src/passkey/appAttestRoot.ts`. Its SHA-256 fingerprint is
  `1cb9823ba28ba6ad2d33a006941de2ae4f513ef1d4e831b9f7e0fa7b6242c932`, and a test holds it to that. Production trusts
  this root only. A test root is passed in by the tests alone.
- **Apple's own sample** is committed as `test/fixtures/app-attest/apple-sample-attestation.json`. That is the
  attestation object from the validation guide. It verifies against the real root, with the clock set inside its
  leaf's three-day validity.
  - The sample passes the raw challenge string as `clientDataHash`, not its SHA-256.
  - The guide's "expected public key SHA256 hash" does not match its own certificate. The key id does, and that is
    what step 5 needs.
- **The validation category** (`apple_validation_category_01`) is 4 bytes whose byte order Apple does not document.
  Apple's sample reads 1 little-endian.
  - It is checked only when the policy lists the categories it accepts. It is always recorded.
  - Production should accept 4 (App Store), and 2 (TestFlight) during a beta. Set this after the first real binding
    shows the value.

### Android: not yet; the Android leg is a later kind

| What | Source (read 4 Dec 2026) |
|---|---|
| Android 17 adds ML-DSA to Android Keystore: "The SDK exposes both ML-DSA-65, and ML-DSA-87 … using the standard KeyPairGenerator API", running in the TEE | Google, [Security for the Quantum Era: Implementing Post-Quantum Cryptography in Android](https://blog.google/security/security-for-the-quantum-era-implementing-post-quantum-cryptography-in-android/), 25 Mar 2026 |
| `KeyProperties.KEY_ALGORITHM_ML_DSA` ("ML-DSA", defaults to ML-DSA-65), `KEY_ALGORITHM_ML_DSA_65`, `KEY_ALGORITHM_ML_DSA_87`: added in API level 37 | [KeyProperties](https://developer.android.com/reference/android/security/keystore/KeyProperties) |
| StrongBox supports "RSA 2048, AES 128 and 256, ECDSA, ECDH P-256, HMAC-SHA256, Triple DES": no ML-DSA | [Android Keystore system](https://developer.android.com/privacy-and-security/keystore), last updated 23 Nov 2026 |
| Key attestation: no mention of ML-DSA keys | [Verify hardware-backed key pairs with key attestation](https://developer.android.com/privacy-and-security/security-key-attestation), last updated 19 Nov 2026 |
| KeyMint's attestation certificate chains: "Android 17 begins the transition of Remote Attestation to a fully PQC-compliant architecture" | the Google post above |

So on Android an ML-DSA key can live in the TEE from API level 37, but not in StrongBox. Nothing documented proves to
a server that an ML-DSA key is hardware-backed: no key attestation is documented for ML-DSA keys. Without that, a
server cannot tell a TEE key from one a modified app made in memory. **No Android kind is built.** It is a later kind
(`android-keystore`), to be added to `PQ_LEG_KINDS` when key attestation covers ML-DSA keys. Its binding would then
verify the attestation chain to Google's roots, the attestation challenge and the package, as App Attest's does here.

## Design

### The leg

| | |
|---|---|
| Kind | `app-enclave`, AAGUID `d0bf99f4-c203-41ca-a9f4-e3fcb7d76f11`, in `PQ_LEG_KINDS` (`src/passkey/pqLegGuard.ts`) beside the PQ Authenticator and the TPM key host |
| Key | ML-DSA-65 (COSE -49), `SecureEnclave.MLDSA65.PrivateKey` with `[.privateKeyUsage, .biometryCurrentSet]`, this device only |
| Credential id | base64url(SHA-256(raw public key)) |
| Pinned at binding | the public key (as a COSE AKP key, RFC 9964), its SPKI SHA-256 (in the audit log), the origin `ios:app-id:<App ID>`, the RP id; the App Attest key, App ID and environment (`app_enclave_legs`) |
| What it signs | WebAuthn-shaped, so the existing verifiers check it unchanged: authenticatorData = SHA-256(RP id) ‖ 0x85 (UP, UV, ED) ‖ counter ‖ CBOR {"purser-uv": "secure-enclave"}; clientDataJSON = {type webauthn.get, challenge, origin ios:app-id:…}; ML-DSA-65 over authenticatorData ‖ SHA-256(clientDataJSON) |
| User verification | `purser-uv: secure-enclave` counts for this kind only, and this kind needs it (`uvRefusal`) |
| Where the company requires attested legs | (`requireLegAttestation`, as for the security-key leg) an app-enclave leg binds only with a **production** App Attest attestation, under a policy that **enforces** the validation category (`validationCategories` named), and an attestation that carries one; otherwise refused (`test/app-enclave-leg.test.ts`). Without the requirement nothing changes. |

**Binding.** The console opens the usual binding window (`startPqLeg`). The app then does the following:

1. It makes the ML-DSA key and an App Attest key.
2. It asks Apple to attest the App Attest key over SHA-256 of a JSON client data. The client data names the window's
   challenge, the RP id, the passkey to bind to, the leg's credential id and the SHA-256 of the ML-DSA public key.
3. It sends the attestation, the client data, the key id and the public key.

`finishAppEnclaveLeg` (`src/passkey/appEnclave.ts`) then does the following:

1. It verifies the attestation (root, App ID, environment, counter 0).
2. It holds the client data to this window, this passkey and this exact key.
3. It refuses an App Attest key already bound.
4. It runs the binding every leg runs (`completeLegBinding`): the hardware passkey and the new leg both sign
   pqBindHash(passkey, leg, SPKI hash), and an active leg vouches while one is active.

A WebAuthn registration that claims the app's AAGUID is refused. This kind binds through App Attest only.

**Approval.** The app makes an App Attest assertion over the leg's clientDataJSON. It reads the counter in it, then
signs with the leg using that counter. The assertion travels in `clientExtensionResults.purserAppAttest`. `checkPqLeg`
does three things:

- it verifies the ML-DSA signature, as for every leg;
- it checks the App Attest assertion: the attested key, the App ID, and a counter above the last;
- it checks that the App Attest counter is the leg's signed counter.

The execution guard re-verifies the stored ML-DSA signature over the exact terms. It runs the same code for every leg.

### The approval channel

`src/approve/pqchannel/` carries approval requests to the app and approvals and declines back. It is modelled on:

- Signal's [PQXDH](https://signal.org/docs/specifications/pqxdh/) (revision 3, 2023-05-24, updated 2024-01-23);
- the [Double Ratchet](https://signal.org/docs/specifications/doubleratchet/) (revision 4, 2025-11-04);
- [SPQR](https://signal.org/blog/spqr/) (2 Oct 2025);
- Apple's [iMessage PQ3](https://security.apple.com/blog/imessage-pq3/) (21 Feb 2024): a post-quantum initial key
  establishment, then a periodic post-quantum rekey "to self-heal from key compromise".

| | |
|---|---|
| Opening | The app runs RFC 9180 HPKE, base mode, to Purser's channel key, using the registered X-Wing suite (0x647a, HKDF-SHA256, AES-256-GCM) from `src/crypto/pqenc/`. The exporter gives one root key per direction. The opening carries the app's first ratchet key and the bound leg's ML-DSA signature over SHA-256("purser/pqchannel/hello/v1" ‖ the opening), checked against the pinned leg. Only the holder of the leg opens a channel for it. Only the holder of Purser's channel key can answer. |
| Ratchet | Each direction has its own root key, advanced only by its sender, so the two never diverge. A KEM step is X-Wing.Encap to the peer's newest published key, then HKDF-Extract(root, shared secret). It gives a new root key and chain key, bound to the target key's id and the ciphertext's hash. A sender steps at every round trip (the peer published a key it has not used) and every 8 messages one way. Each message key is HMAC(chain, 1) and the chain moves to HMAC(chain, 2). The AEAD is AES-256-GCM over the header's exact bytes. |
| Why X-Wing for the steps | Each step is a fresh ML-KEM-768 encapsulation and an X25519 one, so a step is secret while either holds (as PQ3 pairs Kyber with ECDH). It reuses the KEM this repository already holds to its published test vectors, instead of adding a new primitive. |
| Delivery | Strictly in order. A replayed or reordered message is refused, and the sender sends it again. A refused message leaves the state as it was. There are no skipped-message keys and no out-of-order window: both are features this channel does without. |
| Kill switch | `pq-channel-suite:purser.pqchannel/x-wing-ratchet/v1` on the crypto-agility switch (`src/config/cryptoAgility.ts`). Off, or a malformed override, means nothing is sealed or opened. |
| What it does not do | It never makes an approval valid. An approval through the channel goes to `checkPqLeg` and `processAssertion` as it is, and the reference client recomputes each request's terms hash before anything is shown. |

## What the hardware gives, and what it does not

| It gives | It does not give |
|---|---|
| An ML-DSA-65 private key that never leaves the Secure Enclave (Apple's documentation), usable on this device only | Proof to the server that the ML-DSA key is in the Secure Enclave. App Attest attests its own P-256 key, not the ML-DSA key. The server knows only that Purser's genuine app, on a genuine device, named this ML-DSA key's hash in attested client data. That the app made the key in the Secure Enclave is a property of the app's code, which Apple signed. |
| Biometry before use, by the access control (`.biometryCurrentSet`: a new face or finger invalidates the key) | A hardware statement in each signature that biometry happened. `purser-uv: secure-enclave` is the app's claim, as `prf` and `tpm` are the other kinds'. |
| Apple's statement that the app is genuine (App Attest), with a counter that catches a replayed or cloned assertion | Post-quantum strength for that statement. App Attest is ECDSA (a P-256 key, a P-384 chain). A quantum attacker could forge an attestation, but would still need the CFO's hardware passkey and the leg's binding signatures. The leg's own signatures are ML-DSA. |
| A second, independent key beside the hardware passkey | Protection against a CFO who approves the wrong terms. The app shows the terms it hashed itself. What it shows is only as good as the app's screen. |

## App Attest is classical, and what does not rest on it

App Attest is Apple's: an ECDSA P-256 key per app instance and a P-384 certificate chain to Apple's root. Apple fixes
it and offers no post-quantum form, so Purser cannot change it. It is one check among several, and the leg's security
never rests on it alone:

- **The ML-DSA key is pinned at binding.** `finishAppEnclaveLeg` stores the leg's ML-DSA-65 public key
  (`pq_legs.public_key`, its SPKI hash in the audit log). Every approval and every execution-guard re-check verifies
  the leg's ML-DSA signature over the exact terms against that pinned key. A forged App Attest assertion cannot change
  which key must sign.
- **The binding needs two more signatures.** The hardware passkey and the new leg both sign `pqBindHash` at binding.
  When a leg is already active, it must vouch for the new one. An attestation alone binds nothing.
- **The passkey is still required.** An app-enclave leg alone approves nothing. Each approval needs the hardware
  passkey's signature and the leg's signature over the same challenge.
- **The execution guard ignores App Attest.** It re-verifies only the stored ML-DSA signature, with the pinned key.

So someone who breaks ECDSA could pass a fake app off as genuine. They would still need the CFO's hardware passkey and
the pinned ML-DSA key. Refusal test: `test/app-enclave-leg.test.ts`, "App Attest is Apple's and classical". In it, an
App Attest assertion over the right client data carries an ML-DSA signature by another key. It is refused at the
approval, and the guard refuses it again when it is stored by force.

## Limits

- **The app is not built.** `apps/ios/PurserApproveKit/` is code only. It was written without Xcode or an iOS SDK and
  has never been compiled or run.
- **The channel is tested in TypeScript only.** The server and a TypeScript client are tested in
  `test/pq-channel.test.ts`. The Swift app must implement the same construction, or run the TypeScript reference.
- **The ML-DSA signature format and the biometry check per signature** are not stated by Apple (above). Confirm both on
  a device before going live.
- **Wiring is still to do.** The server functions (`finishAppEnclaveLeg`, `acceptChannel`, `sealToApp`,
  `openFromApp`) are built and tested, but not yet wired to an HTTP route of the engine or the runner. Purser's channel
  key (a 32-byte seed) is passed in: the owner chooses where it is kept, as a secret, never in code or logs.
- **Channel state is stored in the ledger.** The state holds secret keys, so the ledger's protection is the channel's.
- **One device per leg.** A lost phone means binding a new leg, vouched by an active one, or the recovery path of
  [recovery-keys.md](recovery-keys.md).
- **App Attest's fraud metric is not used.** The receipt is stored, but not exchanged with Apple.

## What the owner must do in the app

1. **App ID and entitlement.** Note the Team ID and bundle id: the App ID is `<TeamID>.<bundle id>`. Enable App Attest
   with `com.apple.developer.devicecheck.appattest-environment` set to `production` for release.
2. **Server policy.** Set the server's `AppAttestPolicy`: `appIds: ["<TeamID>.<bundle id>"]` and
   `environment: "production"`. Set `validationCategories` once the first binding shows the value (see above).
3. **Leg and App Attest key.** Make the leg with `EnclaveLeg.create()` and the App Attest key with
   `AppAttest.create()`. Keep the leg's handle and the App Attest key id in the keychain, this device only.
4. **Confirm Apple's signature format on a device.** Sign a known message with the Secure Enclave key, then verify it
   with the server's ML-DSA-65 check (`@noble/post-quantum`, empty context). Also confirm that every signature asks
   for Face ID.
5. **Binding.** Bind through the console's window with `WireFormat.bindRequest`, plus the leg's binding signature
   (`WireFormat.legAssertion` without App Attest) and the hardware passkey's.
6. **Approvals.** Approve with `WireFormat.legAssertion(…, appAttest:)` over `WireFormat.approvalChallenge(termsSha256:)`.
   Recompute the terms hash from the terms shown, as the TypeScript client does (`termsHash`, canonical JSON), and
   refuse a request whose hash differs.
7. **Wiring.** Wire `finishAppEnclaveLeg` and the channel functions to routes, then give Purser a channel key: a 32-byte
   seed kept as a secret. Pin its id (SHA-256 of its public key, first 16 bytes) in the app.

## Tests

| Test | What it covers |
|---|---|
| `test/app-enclave-leg.test.ts` | Apple's root by fingerprint; Apple's own sample attestation against Apple's real root. Each refusal: another App ID, development where production is required, a category not allowed, other client data, expiry, another root, a key id that is not the key's, trailing bytes, a swapped ML-DSA key, another window or passkey, a nonzero attestation counter, a missing binding signature, a reused App Attest key, a WebAuthn credential claiming the app's AAGUID. At approval: an App Attest counter going backwards, a missing or foreign assertion, a leg counter not App Attest's, the leg over other terms (at the approval and at the guard), the leg alone, the passkey alone. A committed golden vector of the wire format, verified by the guard's own check, and the Swift reference's constants held to the server's. |
| `test/pq-channel.test.ts` | Opening only with the bound leg's signature. A KEM step at every round trip and every 8 messages. Refusals: changed ciphertext, header or encapsulation; replay; reorder; wrong session or recipient. Each refusal leaves the state untouched. A stolen app state stops opening messages after one round trip, and today's keys do not open yesterday's message. The kill switch, and a malformed override, fail closed. An approval over other terms is refused although the channel delivered it. |
| `test/crypto-agility.test.ts` | The channel's suite is a scheme the switch knows and probes. |

```sh
npx vitest run test/app-enclave-leg.test.ts test/pq-channel.test.ts test/pq-leg.test.ts test/crypto-agility.test.ts
```
