# The post-quantum passkey: an ML-DSA leg beside the hardware passkey

*4 December 2026. Experimental. Test money only.*

Purser's approval is a WebAuthn signature over SHA-256("purser/approve/v1" ‖ terms_sha256). Today every platform
passkey (Secure Enclave, TPM/Windows Hello, Google Password Manager) signs it with ES256, which a large enough quantum
computer breaks. This change adds a **post-quantum leg**: a real ML-DSA WebAuthn credential (COSE alg -50 or -49,
RFC 9964) that signs **the same challenge beside the hardware passkey, never instead of it**. Once a company binds one,
an approval needs both signatures, and the execution guard re-verifies both before any transfer.

Where the ML-DSA key comes from, in the order an approver should prefer:

1. a hardware or password-manager authenticator that makes ML-DSA passkeys itself (section 6: a YubiKey from Yubico's
   PQC beta, 1Password 8.12.44 or later); Purser takes it as the leg with no extension at all;
2. the **Purser PQ Authenticator** (`pq-authenticator/`), a Chromium extension that is a WebAuthn authenticator for
   Purser's own origins only, **with** the native **Purser PQ key host** (`com.purser.pq_key_host`, being built by
   another agent) that keeps the seed sealed in the computer's TPM 2.0;
3. the Purser PQ Authenticator alone: the seed in the browser profile, wrapped under a key that only the platform
   passkey's PRF output (Face ID, Touch ID, Windows Hello) unlocks.

The extension is experimental. It exists for platforms that have no ML-DSA authenticator yet; it is never the only key.

## 1. What the result is, honestly

To approve a payment in a company with a leg, an attacker needs **both**:

- to defeat the hardware passkey: the person's own Face ID / Touch ID / Windows Hello on their device, or a quantum
  computer that breaks ES256 (P-256 ECDSA); **and**
- to defeat the ML-DSA leg: steal or use the ML-DSA key (malware on the approver's computer at signing time, for the
  software leg; the TPM-sealed key plus its TPM PIN, for the key host's), or break ML-DSA.

That is strictly stronger than the classical passkey alone (nothing was removed from it), and it stays secure against a
quantum attacker as long as ML-DSA holds. When a platform ships ML-DSA inside its secure element, the leg moves into
hardware by enrolling that authenticator as the leg (section 6): **no server change**. What it is not:

- the software leg is not a secure element. Its seed is wrapped (AES-256-GCM) at rest and unwrapped only in the
  extension's service worker, for the milliseconds of one signature; malware that controls the browser at that moment
  can use it. The TPM key host removes the seed from the browser entirely;
- the PIN fallback is weaker: a copied browser profile can be guessed offline at scrypt's cost. The leg says in its
  signed bytes how it was unlocked (`purser-uv`: `prf`, `pin`, `tpm`), and Purser refuses `pin` unless the company
  allows it: no company does by default, and only the CFO's signed policy change of `approval.pq_pin_fallback` to
  `on` allows it (a loosening, so Face ID), counted only while that change's passkey signature verifies (4 Dec review,
  L1; the earlier `pq_policy.pin_fallback` row allows nothing);
- the extension is a supply chain of its own (section 8), and Chrome desktop only for now;
- attestation is "none" for every leg, so its AAGUID and its `purser-uv` are the authenticator's own claim. The label
  the console shows (section 4) is what the authenticator says it is; the security above does not rest on it.

## 2. Research (sources opened, 4 Dec 2026)

### a. Do browsers and passkey providers pass ML-DSA through?

- **Chrome itself, measured here.** The preinstalled Chromium (159.0.8154.6, Playwright 1.65.1) through CDP
  `WebAuthn.addVirtualAuthenticator` (ctap2, internal): `navigator.credentials.create` with pubKeyCredParams -48, -49
  or -50 makes an ML-DSA credential, and `getPublicKey()` returns its SPKI (1334, 1974, 2614 bytes: RFC 9881's
  encoding); -49 then -7 gives -49 (the RP's order); an unknown alg (-999) alone is refused with NotAllowedError;
  `get()` returns a 3309-byte ML-DSA-65 signature. So Chrome passes the RP's pubKeyCredParams, -49 included, to a CTAP2
  authenticator and parses an AKP key in the answer. The same Chromium has WebCrypto ML-DSA (`generateKey` with
  "ML-DSA-65" works). `test/browser/pq-virtual.check.ts` runs this against Purser's server (section 7).
  Corbado reports the same for Chrome 157's virtual authenticator
  ([Corbado, 19 Nov 2026](https://www.corbado.com/blog/are-passkeys-quantum-safe)).
- **Browser extensions.** An extension that wraps `navigator.credentials` in the page's MAIN world (what password
  managers' passkey features do, and what the Purser PQ Authenticator does) writes the whole response itself; Chrome's
  WebAuthn is not involved, so nothing in Chrome filters the algorithm. Chrome's own interception API,
  [`chrome.webAuthenticationProxy`](https://developer.chrome.com/docs/extensions/reference/api/webAuthenticationProxy),
  hands the extension `PublicKeyCredentialCreationOptions` as JSON (pubKeyCredParams included), but once attached
  "regular processing of WebAuthn requests is suspended" for every site, and there is no per-request way to let the
  browser handle one. It is built for remote desktop; Purser needs the hardware passkey to keep working through the
  browser's own WebAuthn, so it is not used. The page does not say whether Chrome checks the algorithm of a
  `responseJson` it is given; not tested.
- **Android.** A provider's `BeginCreatePublicKeyCredentialRequest` carries `requestJson`, "the request json to be used
  for registering the public key credential", and the full `CreatePublicKeyCredentialRequest` follows when the user picks
  the provider ([Android reference](https://developer.android.com/reference/androidx/credentials/provider/BeginCreatePublicKeyCredentialRequest));
  Chrome on Android 14+ uses the provider the user chose in system settings
  ([Chrome blog](https://developer.chrome.com/blog/passkeys-on-credential-manager)). So pubKeyCredParams reach the
  provider as JSON. Whether Chrome or Credential Manager rejects an AKP key in the provider's answer is not documented,
  and not tested here (no device).
- **iOS / macOS.** `ASPasskeyCredentialRequest` (iOS 17, macOS 14) carries `supportedAlgorithms`, "a list of
  cryptographic signature algorithms that the relying party supports", as `ASCOSEAlgorithmIdentifier` values
  ([Apple](https://developer.apple.com/documentation/authenticationservices/aspasskeycredentialrequest/init(credentialidentity:clientdatahash:userverificationpreference:supportedalgorithms:)-52txr)).
  The identifier is a struct over an integer, so -49 can be expressed; whether the system passes it to a third-party
  provider or accepts an AKP key back is not documented. 1Password says creating an ML-DSA passkey "isn't supported on
  iOS or through the native macOS autofill extension" ([1Password, 20 Oct 2026](https://1password.com/blog/post-quantum-passkeys)),
  and Corbado reports Safari 27 answering an ML-DSA-only request with ES256 (link above).

### b. Prior art

- **Google OpenSK, hybrid Dilithium security key** (Ghinea, Kaczmarczyck, Pullman, Cretin, Kölbl, Misoczki, Picod,
  Invernizzi, Bursztein; [paper](https://elie.net/static/files/hybrid-post-quantum-signatures-in-hardware-security-keys/hybrid-post-quantum-signatures-in-hardware-security-keys-paper.pdf),
  [blog](https://security.googleblog.com/2023/08/toward-quantum-resilient-security-keys.html), [eprint 2022/1225](https://eprint.iacr.org/2022/1225)):
  OpenSK (CTAP 2.1 on TockOS) on an nRF52840 (64 MHz Cortex-M4F), Dilithium in 64 kB of RAM, a "new algorithm
  identifier" for ECDSA+Dilithium with the Dilithium public key as an extra COSE field; credentials wrapped in the
  credential id (AES-256-CBC + HMAC-SHA-256 over the ECDSA key, the Dilithium seed and the RP ID hash). Research, not a
  product, and no registered COSE id. Purser's leg is the same idea (classical and PQ over the same bytes) as two
  standard credentials instead of one composite.
- **FIDO Alliance**: the [white paper on FIDO and PQC](https://fidoalliance.org/wp-content/uploads/2024/04/FIDO-BTC-White-Paper_FIDO-Alliance-and-Post-Quantum-Cryptography.pdf)
  (2024) makes crypto-agility the requirement and tracks NIST; Corbado reports FIDO's allowed-algorithm list has ML-DSA
  only in a May 2026 review draft, and FIDO MDS lists one uncertified ML-DSA-65 authenticator (CanoKey Canary).
- **IETF**: [RFC 9964](https://www.rfc-editor.org/rfc/rfc9964) (May 2026): AKP key type (kty 7), -48/-49/-50, the
  private key is the 32-byte seed, HashML-DSA not registered. [draft-vitap-ml-dsa-webauthn-05](https://datatracker.ietf.org/doc/draft-vitap-ml-dsa-webauthn/)
  is an individual draft ("not endorsed by the IETF") proposing a "minimal" attestation format; Purser does not use it.
- **Trussed / SoloKeys / Nitrokey**: searched; found no public ML-DSA work. Nothing to cite.
- **Shipping ML-DSA authenticators**: section 6.

### c. The format the authenticator must produce (W3C WebAuthn Level 3, [webauthn-3](https://www.w3.org/TR/webauthn-3/))

- authenticatorData = rpIdHash (32) ‖ flags (1: UP bit 0, UV bit 2, BE bit 3, BS bit 4, AT bit 6, ED bit 7) ‖
  signCount (4, big-endian) [‖ attested credential data: AAGUID (16) ‖ credentialIdLength (2) ‖ credentialId ‖ COSE
  key] [‖ extensions, CBOR] (section 6.1).
- Attestation "none" (section 8.7): `{ "fmt": "none", "attStmt": {}, "authData": … }`. With conveyance "none" the
  client replaces fmt and attStmt; it does not zero the AAGUID unless that was self attestation (section 5.1.3), so an
  authenticator's AAGUID reaches the RP.
- The assertion signs authenticatorData ‖ SHA-256(clientDataJSON) (section 7.2); an RP must check that the new key's
  alg is one of its pubKeyCredParams (section 7.1); an authenticator that supports none answers NotSupportedError.
- For ML-DSA: pure ML-DSA with the empty context (RFC 9964 section 5).

## 3. The Purser PQ Authenticator (`pq-authenticator/`)

A Chromium MV3 extension, built by `node pq-authenticator/build.mjs [--dev] [out]` (esbuild; @noble/post-quantum 0.7.1,
@noble/hashes 2.4.0 and zod 4.6.7 pinned exactly in its `package.json` and bundled; no CDN, no remote code, no eval;
`BUILD.json` lists each file's SHA-256 and the build's `mode`). Load `pq-authenticator/dist/` unpacked
(chrome://extensions, Developer mode). Two modes, one build-time flag (`__PURSER_DEV_BUILD__`, read by
`src/core/purser.ts` `DEV_BUILD`): **release** (`npm run build`, the default; what `npm run pack` packs, and the only
build it packs) and **dev** (`npm run build:dev`, for the local browser check only).

```
page (Purser origin)                 extension
  navigator.credentials.create/get
   └─ content-main.ts (MAIN world) ──postMessage──> content-isolated.ts ──runtime.sendMessage──> background.ts (service worker)
        falls through to the browser's                                     origin from MessageSender (never the page),
        own WebAuthn for everything                                        top frame only, allow-listed origins only
        the extension does not take                                        │
                                                                          ├─ windows.create/tabs.update ─> confirm.html (its own window)
                                                                          │      shows origin, payee, amount; re-hashes the terms;
                                                                          │      platform passkey PRF -> unlock key (non-extractable)
                                                                          └─ unwrap seed, ML-DSA sign, wipe (service worker only)
```

- **Origins**: `https://purser-try.max-31b.workers.dev` and `https://kit11.max-31b.workers.dev`; `http://localhost`
  (any port) **in a dev build only**: a release build's manifest does not match it and its service worker refuses it
  (the source run unbuilt, as in the tests, refuses it too). Content scripts are injected there only (manifest
  `matches`), and the service worker checks the tab's origin again from `MessageSender.origin`. The RP ID must be the
  origin's own host.
- **What it takes**: a `create` only when the RP offers ML-DSA **and** asks for a Purser leg
  (`extensions.purserPqLeg`); a `get` only when `allowCredentials` names one of its own credentials for this origin.
  Everything else (every hardware passkey) goes to the browser's own WebAuthn, untouched.
- **The page's options, parsed strictly**: `takeCreate` and `takeGet` read the page's WebAuthn options only after a
  strict zod parse (`src/core/options.ts`: WebAuthn Level 3's JSON options, the claim as exactly one of `terms`, `bind`,
  `vouch` or `revoke`, unknown keys refused). A request it would take that carries anything Purser's page does not send
  is refused, never half read; one that is not for it still falls through. The claim is then recomputed into the
  challenge (`explain`), when the request is taken and again when signing. Tested: test/pq-authenticator-options.test.ts.
- **Which ML-DSA**: ML-DSA-87 (-50) when offered, else ML-DSA-65 (-49): the highest level the application supports
  ([CIRG statement 1, 30 Nov 2026](https://cirg.org/statements/1/)). Purser's leg page offers both, so it makes -87.
- **What you see is what you sign**: the page passes its claim in `extensions.purser` (`terms`, `bind`, `vouch` or
  `revoke`). The service worker and then the window each recompute the hash (terms: RFC 8785 canonical JSON, as Purser
  hashes them) and SHA-256("purser/approve/v1" ‖ hash); only when that equals the challenge does the window offer to
  sign, showing the origin, the payee and the amount from the terms themselves, and then every other member of the
  signed terms by its path. Terms with a value it cannot show in full are refused, naming the member: a payee, an amount
  or another fact it names in plain words longer than 400 characters, any other value longer than 20,000 (the longest
  task mandate is about 13,000 and is shown), or one with a control character or one that draws nothing (a zero-width or
  reordering character, a filler, a variation selector, also the one behind some emoji, or a blank braille cell). "Approve this payment?" stands over payments only; any other kind,
  such as a policy change, is "Approve this request?" with its kind and its new values. A challenge it cannot explain is
  refused and the window says why. Tested: test/pq-authenticator-core.test.ts. Browsers ignore the unknown extension inputs, so the same call is harmless to the
  hardware passkey.
- **Bytes**: section 2c, with AAGUID `8f5c3a61-4d2e-4b7a-9c3e-2a6d5f1b0e47`, flags UP|UV(|AT)|ED, never BE/BS, a
  counter that moves forward, COSE `{1: 7, 3: alg, -1: pub}`, and the authenticator extension `{"purser-uv": …}`.
- **Key store** (`src/core/vault.ts`): each seed AES-256-GCM-wrapped under a vault key VK, with the credential id and
  RP ID as associated data; VK wrapped under (a) HKDF-SHA-256 of the platform passkey's PRF output (a passkey the
  extension makes for its own RP ID, the extension id; Chrome allows WebAuthn from extension pages, measured) and,
  optionally, (b) scrypt(PIN; N = 2^17, r = 8, p = 1; OWASP's scrypt floor, 128 MiB, about 0.6 s per guess here;
  8 characters at least; each try counted before it is made; 8 wrong tries erase the PIN's wrapping, as a CTAP2
  authenticator blocks at 8). VK and both unlock keys are non-extractable WebCrypto keys; the unlock key goes from the
  window to the service worker as a CryptoKey (structured clone), not as bytes. UV is set only after VK unwrapped.
  Seeds and expanded secret keys are overwritten after each signature (JavaScript gives no promise that no copy exists).
- **One window**: the window is reused for the next request while it is open. Besides keeping one place on screen,
  this keeps the same platform authenticator session, which the end-to-end test needs (Chromium's virtual
  authenticator lives per tab, and its PRF secret cannot be copied to another: measured).
- **Native key host seam** (`src/core/keyHost.ts`, section 5): when `com.purser.pq_key_host` answers `hello`, new keys
  are made there and signed there; the window still shows and checks everything first.

## 4. Purser's server (`src/passkey/pqLeg.ts`, `src/passkey/pqLegGuard.ts`)

- `POST /v1/engine/passkey/pq/start`: a ten-minute window for the signed-in person's own hardware approval key (it
  must not itself be ML-DSA), the leg ids to exclude, and the active legs that must vouch (`vouch_keys`).
- `POST /v1/engine/passkey/pq/finish` `{ credential, partner_binding, pq_binding, vouch? }`: the registration verifies
  (attestation "none", UP, UV, an RFC 9964 key, not backup-eligible); **both** keys sign
  SHA-256("purser/approve/v1" ‖ pqBindHash), pqBindHash = SHA-256("purser.pq-leg.bind/v1\n" hardware id "\n" leg id
  "\n" SHA-256(leg SPKI)); while any leg is active, an active leg vouches over the same hash, and a passkey's own leg is
  replaced only with that leg's signature. The company then requires the leg, from its policy row **and** its audit
  log (deleting the row lifts nothing).
- `POST /v1/engine/proposals/{id}/approve` `{ terms_sha256, credential, pq }` and the /try pay route `{ terms,
  credential, pq }` (its body cap 8 KB -> 16 KB): ES256 alone refused, ML-DSA alone refused, the leg's signature over
  other terms refused. The leg's signature is stored (`pq_leg_assertions`) and the execution guard
  (`approvalSignatureRefusal` -> `pqLegRefusal`) re-verifies it over the exact terms, synchronously, before any transfer.
- `POST /v1/engine/passkey/pq/{credential}/revoke` `{ assertion }`: only the leg's own signature over
  SHA-256("purser/approve/v1" ‖ SHA-256("purser.pq-leg.revoke/v1\n" id)) removes it; the requirement stays, so the
  passkey approves nothing until a new leg is bound. A new leg then needs an active leg's vouch, or a recovery that two
  people confirmed with their own passkeys, or the only one who holds an approval key, and that cooled off for 72 hours
  (`src/passkey/pqLegRecovery.ts`); a passkey
  that is revoked, replaced or erased takes its legs with it, and each leg's binding and revocation is in the company's
  key log where it is on (key type `pq_approval_key`, authorisation `pq_bound`).
- **Which keys turn hybrid approvals on, where the key log is on** (formal-bindings, [formal-model.md](../evidence/formal-model.md)):
  only a leg bound to a key the log holds as the CFO's (its first key, a key endorsed by an active key, or a key
  adopted when the log was switched on), active and past any cooling-off at the leg's place in the log. A key enrolled
  on an operator's word (`cosigned`, `recovery`, `restart`) is refused a leg (`legPartnerRefusal`, at the start and
  again at the commit), cooled off or not, so it never turns hybrid on and never holds the vouch a CFO's leg would
  need. A CFO key that came back through a recovery or a restart is such a key: it approves, but it turns nothing
  hybrid; a key it endorses does. Fail closed: a leg counts unless the verified log positively shows it bound to such
  a key (with the log off, not verifying, behind the ledger or lacking the leg or its passkey, it counts), and a key's
  revocation is judged by log order, not by the times entries carry. **On deploy**, a company whose only legs belong
  to such keys (bound before this rule) drops to classical approvals: `pqRequired` records it once (audit row
  `pq_policy.legs_not_counted`) and raises the key log alarm `hybrid_not_on` for every owner. The CFO-signed
  `approval.pq_required` and a new company's default are unchanged; only what turns them into force is. A partner key
  whose enrolment the replay finds a problem with (a verifier that drifted) is one the log cannot judge: its leg counts.
- **The trade-off: one hop of endorsement.** A key enrolled on an operator's word binds no leg, but once cooled off it
  approves and may endorse a new key, which is then a CFO key: that key binds a leg that counts. This is what keeps a
  recovered CFO from being stranded in a company that requires hybrid approvals (the recovered key kR cools off,
  endorses kE, and kE binds its leg with an active leg's vouch or after a two-person leg recovery;
  `test/pq-leg-keylog.test.ts`). What it costs is availability only: an operator's key that is not vetoed during its
  cooling-off can, through the key it endorses, turn hybrid approvals on, which only refuses more (the classical keys
  then need a leg); it never moves money, and every step is in the key log and told to every owner.
- `purser-uv`: Purser's own authenticators (their AAGUIDs) must say `prf` or `tpm`, or `pin` where allowed; another
  ML-DSA authenticator (a security key, a password manager, Chrome's) verified the person by its own means, which its UV
  flag states.
- `GET /v1/engine` lists the legs: "post-quantum passkey (ML-DSA-87, Purser PQ Authenticator)", "post-quantum passkey
  (ML-DSA-65, hardware-sealed (TPM), Purser PQ key host)", or "post-quantum passkey (ML-DSA-65)" for another
  authenticator; and "hybrid post-quantum approval (passkey + ML-DSA-87, unlocked by the passkey's PRF)" for the
  console's own worker leg (below).
- **The console's worker leg, the default kind** (4 Dec, [post-quantum.md](post-quantum.md#hybrid-post-quantum-approval-passkey--ml-dsa-87-today)):
  Purser Cloud's console binds an ML-DSA-87 leg made by its own dedicated Web Worker (`src/passkey/pqWorker.ts`,
  AAGUID `42b68eaf-284d-4e0a-a383-f0e7e8885558`, `purser-uv: "prf"`), its seed wrapped under the hardware passkey's PRF
  output; `finish` then also takes `wrap` (the wrapped seed for this passkey and company, kept in `pq_leg_wraps`;
  `GET /v1/engine/passkey/pq/wraps` hands a person their own), and accepts this kind backup-eligible (it is as synced as
  its passkey). Every other rule above is the same code. The /try pages do not call these routes yet; their page side is
  `src/passkey/pqLegPage.ts` (`PurserPqLeg.bind/approve/revoke`), ready to inline.

## 5. The native PQ key host protocol, `purser.pq-key-host/v1` (for the host's implementer)

Chrome native messaging (32-bit length-prefixed JSON on stdin/stdout), host name `com.purser.pq_key_host`. Its
manifest (Linux: `~/.config/google-chrome/NativeMessagingHosts/com.purser.pq_key_host.json`; Chromium:
`~/.config/chromium/NativeMessagingHosts/`; Windows: the registry key `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.purser.pq_key_host`):

```json
{ "name": "com.purser.pq_key_host", "description": "Purser PQ key host (TPM-sealed ML-DSA)", "path": "/usr/lib/purser/pq-key-host",
  "type": "stdio", "allowed_origins": ["chrome-extension://<the Purser PQ Authenticator's extension id>/"] }
```

One request per message; every message has `v: "purser.pq-key-host/v1"` and `id` (8 to 64 base64url characters,
echoed in the answer). All bytes are base64url without padding. **Both sides validate strictly**: unknown fields,
other versions, wrong lengths are errors (the extension's zod schemas, `pq-authenticator/src/core/keyHost.ts`, are the
reference; `HostRequest` is exactly what the host must accept).

| op | request | answer (ok) |
|---|---|---|
| `hello` | `{v, id, op}` | `{v, id, ok: true, op: "hello", host: {name ≤ 80, version ≤ 40}, algs: [-50, -49], sealing: "tpm2"}` |
| `create` | `{v, id, op, rpId (lowercase host), alg: -49 \| -50, userHandle (1-64 bytes)}` | `{v, id, ok: true, op: "create", alg, credentialId (16-64 bytes), publicKey (1952 or 2592 bytes, FIPS 204 pkEncode), sealing: "tpm2"}` |
| `sign` | `{v, id, op, rpId, credentialId, authenticatorData (37-1024 bytes), clientDataHash (32 bytes)}` | `{v, id, ok: true, op: "sign", signature (3309 or 4627 bytes)}` |

Error answer: `{v, id, ok: false, error: {code, message ≤ 400}}`, code one of `bad_request`, `not_found`,
`pin_blocked`, `pin_wrong`, `user_cancelled`, `tpm_error`, `unsupported`.

The host MUST: generate the 32-byte seed inside the TPM-backed flow and keep it sealed (PCR policy and a TPM-enforced
PIN with dictionary-attack lockout); bind each key to its `rpId` and refuse `sign` for another; refuse
`authenticatorData` whose first 32 bytes are not SHA-256(rpId), whose flags lack UP and UV, or that sets AT, BE or BS;
ask its own PIN for every `sign` (and `create`); sign exactly `authenticatorData ‖ clientDataHash` with pure ML-DSA,
empty context; never export the seed. The extension writes authenticatorData (with `purser-uv: "tpm"` and AAGUID
`3b9e0c27-7f41-4d58-a2c6-91e4d7b0f5a3` at creation), checks the challenge against the shown terms before it asks, and
verifies the host's signature with the credential's public key before it returns it.

## 6. Real ML-DSA authenticators (prefer these to the extension)

| Authenticator | Status | Purser |
|---|---|---|
| YubiKey, Yubico PQC beta | Public beta from 3 Nov 2026: ML-DSA passkeys, a new FIDO attestation; "early access for testing and evaluation, not production use" ([Yubico](https://www.yubico.com/pqc-beta-program/)) | Enrol as the leg (attestation "none"), or, since 4 Dec, as the attested `security-key` leg kind once its attestation and MDS entry are known ([post-quantum.md](post-quantum.md#hardware-security-keys-a-post-quantum-leg-kind)). Not tested here (no device) |
| 1Password 8.12.44+ | ML-DSA passkeys "only … for websites that support ML-DSA"; not on iOS or the native macOS autofill extension ([1Password](https://1password.com/blog/post-quantum-passkeys)) | Enrol as the leg. Not tested here (no account) |
| Chrome's virtual authenticator | ML-DSA-44/65/87 in DevTools (Chrome 157 per Corbado; Chromium 159 measured) | **Tested**: `test/browser/pq-virtual.check.ts` binds it and pays (section 7) |
| CanoKey Canary | One uncertified ML-DSA-65 entry in FIDO MDS (per Corbado; confirmed in MDS3 BLOB no 305 on 4 Dec: -49 in its getInfo algorithms, `NOT_FIDO_CERTIFIED`, [record](../evidence/fido-mds3-2026-12-04.json)) | Not tested |

Apple, Google and Microsoft have announced no ML-DSA passkeys (Corbado). The rule does not change with the
authenticator: the ML-DSA credential is the leg beside the hardware passkey, both required.

## 7. Evidence

- `test/browser/pq-authenticator.check.ts` (Chromium 159, the extension loaded, new headless; a local Purser Cloud with
  a real engine): the hardware passkey (virtual, ES256) enrols through the browser untouched; the extension sets up
  with the platform passkey's PRF (a virtual authenticator with PRF on its window), makes an ML-DSA-87 leg, binds it;
  a payment's window shows Bergtex Textil GmbH, 1850.00 EUR and the terms' SHA-256; ES256 alone and ML-DSA alone are
  refused; both approve; one cent changed after signing is refused and nothing moves; the exact terms are paid through
  the execution guard; a claim that does not hash to the challenge is refused in the extension's window; 127.0.0.1
  (not on the list) gets no wrapper and nothing; a wrong PIN leaves the key store locked (7 tries left).
- `test/browser/pq-virtual.check.ts`: Chrome's own virtual authenticator's ES256 passkey and ML-DSA leg bind, approve
  and pay; ES256 alone refused. Chrome's ML-DSA signatures verify with Purser's verifier (pure ML-DSA, empty context).
- `test/pq-leg.test.ts`: binding (each signature missing or wrong refused, ES256 as a leg refused, vouch, replacement,
  PIN policy, TPM label), approval (each refusal), the guard (a stored leg signature altered or deleted, the policy row
  deleted), removal (only by itself; the requirement stays), and the cloud routes end to end.
- `test/pq-authenticator-core.test.ts`: the bytes read back by Purser's verifiers (-49 and -87), pure ML-DSA, the claim
  checks, the key store (wrong PRF key, wrong PIN, 8 tries, AAD binding), the authenticator without Chrome, and the
  key host seam with a fake host (every malformed answer and a non-verifying signature refused).

## 8. Threat model and limits

| Threat | Leg in the extension (PRF) | With the TPM key host |
|---|---|---|
| Phishing site | Not on the origin list: no wrapper, nothing asked; and WebAuthn binds both signatures to the origin | same |
| Page script lies about the payment | The window hashes what it shows, and shows every member it hashes; a mismatch, or a member it cannot show in full, is refused | same |
| Malware reading the profile at rest | Wrapped seeds only; PRF secret stays in the platform authenticator | No seed in the profile |
| Malware in the browser at signing time | Can use the seed for that moment; still needs the hardware passkey's Face ID | Needs the TPM PIN too |
| Copied profile + PIN fallback | Offline guessing at scrypt cost: weaker, refused by default | TPM lockout |
| Quantum attacker | Must also break ML-DSA | same |
| Malicious extension update | The extension can sign what it wants with the leg, but not the hardware passkey: no payment without Face ID | same |

Limits: Chrome/Chromium desktop only; the MV3 service worker may stop after about 30 s idle (the window pings it every
10 s while open); a lost profile without a PIN loses the leg, and only another active leg can vouch for a new one, or
the leg's removal lifts the vouch requirement (there is no platform recovery for a leg yet); the extension is not
published to the Chrome Web Store, and an unpacked extension is a trust decision of whoever loads it (check
`BUILD.json`).

### AAGUID allowlist for approval keys in Purser Cloud (P08-006, 12 December 2026)

A company may list the models of authenticator its approval keys come from (`POST /v1/security/passkey-aaguids`, a
signed-in owner with a fresh passkey assertion; `cloud/src/passkeyAaguid.ts`). Off until set. Set, a new approval
passkey or security key for high-risk payments whose registration states an AAGUID not on the list, the all-zero AAGUID,
or none readable is refused (`403 aaguid_not_allowed`) before the engine sees it, and every owner is told; a stored list
that cannot be read refuses every enrolment (fail closed). Tested in `test/cloud-passkey-aaguid.test.ts`, refusals
beside successes, with one company's list never touching another's and every query carrying the tenant id.

Its limits, stated plainly:

- **The AAGUID is a claim, not a proof.** Approval passkeys are enrolled with attestation `none`, so the AAGUID is the
  authenticator's own word. A software or modified authenticator can state the AAGUID of any listed model. The list
  keeps honest devices of the wrong kind out (a synced password manager where the company wants hardware keys, a
  personal phone); it does not stop an attacker who forges the claim. Only attestation checked against the FIDO
  Metadata Service proves a model, which Purser does for post-quantum security keys (`src/passkey/attestation.ts`), not
  yet for classical approval passkeys.
- **The all-zero AAGUID is never listed.** Many synced passkeys (iCloud Keychain among them) send it; it names no
  model. A company that sets a list therefore enrols none of them.
- **It is not retroactive.** Keys active when the list is set stay; an owner revokes any that must go.
- **The post-quantum leg is outside it.** Leg kinds are Purser's own AAGUIDs, with their own attestation rule.

## 9. The path to native

- **Android credential provider** (Kotlin, `androidx.credentials.provider.CredentialProviderService`): in
  `onBeginCreateCredentialRequest`, parse `requestJson` and offer a `CreateEntry` only for an allow-listed RP ID whose
  pubKeyCredParams include -50/-49 and whose request carries the Purser leg marker; in the PendingIntent activity show
  origin, payee and amount (from `extensions.purser`), recompute the challenge, and refuse a mismatch. Keep the ML-DSA
  seed wrapped under an Android Keystore AES-256-GCM key with `setIsStrongBoxBacked(true)`,
  `setUserAuthenticationRequired(true)` and `setUserAuthenticationParameters(0, AUTH_BIOMETRIC_STRONG)` (a fresh
  biometric per use); on Android 17, where Keystore has ML-DSA-65/87, generate the key in Keystore itself and drop the
  wrapping. Return the registration/assertion JSON in the same bytes as `pq-authenticator/src/core/webauthn.ts`.
- **iOS / macOS credential provider extension** (`ASCredentialProviderViewController`, iOS 17+): handle
  `ASPasskeyCredentialRequest` when `supportedAlgorithms` contains -50/-49; wrap the seed under a Secure Enclave P-256
  key (`SecKeyCreateRandomKey` with `kSecAttrTokenIDSecureEnclave` and access control `.biometryCurrentSet`), ECIES to
  wrap and unwrap; or use CryptoKit's ML-DSA-65/87 (iOS 26) for the key itself. Whether the system passes -49 to a
  third-party provider and accepts the AKP key back is the open question (section 2a); 1Password's iOS gap suggests not yet.
- **Hardware security key**: OpenSK-style firmware (section 2b) with ML-DSA-87 or -65 as a plain RFC 9964 credential,
  enrolled as the leg; or the Yubico PQC YubiKey when it ships.

These are described, not written: no Android or iOS SDK is available here to build them.

Since 4 December 2026 a third kind of leg exists on the server: **app-enclave**, an ML-DSA-65 key Purser's own iOS app
makes in the Secure Enclave (`SecureEnclave.MLDSA65`, iOS 26) behind `.biometryCurrentSet`, bound through Apple App
Attest instead of a WebAuthn registration, with a post-quantum approval channel to the app and a Swift reference
(`apps/ios/PurserApproveKit/`, code only): [app-enclave.md](app-enclave.md).
