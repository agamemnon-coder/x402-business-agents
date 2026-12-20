# Purser Key: protocols

*4 December 2026. Concept. Compatible by design with Purser's server today, with the post-quantum leg and the native
key host protocol being built on branch `pq-native-passkey` (docs/security/pq-passkey.md there, sections 4 and 5; work
in progress, not yet committed when read), and with plain WebAuthn. Changes this would need elsewhere are listed at the end; none is made here.*

## 1. Two paths, two kinds of credential

| | Standard path | Purser approval path |
|---|---|---|
| Who talks to the device | Any browser or OS, over CTAP 2.2 (USB HID, NFC, BLE) | Purser's client: the Purser PQ Authenticator extension and its native host `com.purser.pq_key_host`, over a CTAPHID vendor command |
| What the device receives | rpId, clientDataHash (32 bytes), allow list | rpId, the canonical **terms**, the full **clientDataJSON**, the two credential ids |
| What the screen shows | "Sign in to example.com" (the RP ID) | The payment (payee, masked IBAN, amount, currency, payee check, terms fingerprint) |
| Credentials it may use | **Login** credentials: ES256, EdDSA, ML-DSA-65/87 | **Approval** credentials only, which refuse the standard path |

Why two paths: over CTAP the device sees only SHA-256 of clientDataJSON, so on the standard path it cannot know what
a challenge means; it can only show who is asking. That is fine for signing in and useless for approving a payment.
And the FIDO client will never send vendor commands itself (CTAP 2.2 section 8.1: command codes 0x40 to 0xBF are for
vendors, and "the FIDO client will never generate these commands"), so the terms reach the device only through
Purser's own client.

**Approval credentials refuse to sign blind.** A credential made through the approval path is marked so in its
sealed record on the device, and a standard `authenticatorGetAssertion` for it is refused. Otherwise malware on the
computer could send the device a bare clientDataHash of an approval challenge through the browser's own WebAuthn and
get a signature without the screen. Purser's server can only trust this marking as far as it trusts the device's
attestation (section 5).

## 2. The approval ceremony

```
 Purser page            Purser PQ Authenticator         native host                 Purser Key
 (navigator.credentials  (extension; origin from          com.purser.pq_key_host      (secure world)
  .get with              MessageSender, never the page)
  extensions.purser
  .terms)
     │ get(challenge, allowCredentials=[ES256 id], purser.terms) ─▶│
     │                         builds clientDataJSON              │
     │                         {type:"webauthn.get", challenge,    │
     │                          origin, crossOrigin:false}         │
     │                         ─── approve {rpId, terms, cdj, ids} ──▶ CTAPHID vendor cmd ──▶ check: canonical terms,
     │                                                                                       challenge = SHA-256(tag ‖ hash),
     │                                                                                       origin, RP, known members
     │                                                                                       draw the screen (e-paper)
     │                                                                                       touch + press (≥ 1.5 s after)
     │                                                                                       sign ES256 (SE) + ML-DSA-87
     │                         ◀── {classical: {authData, sig}, pq: {authData, sig}} ────────┘
     │◀── assertion (ES256) + extensions.purser.pq (ML-DSA) ────────│
     │ POST /v1/engine/proposals/{id}/approve { terms_sha256, credential, pq }
     ▼  Purser verifies both, stores both; the execution guard re-verifies both before any transfer
```

The device's half is `firmware/purser-key-core` (`approval::check`, `Checked::show`, `Shown::confirm`,
`Confirmed::messages`). The server's half exists: ES256 is verified as every hardware passkey is
(`src/passkey/webauthn.ts`) and the ML-DSA leg as RFC 9964 says (`src/passkey/mlDsa.ts`; the leg requirement and
`pqLegGuard` on branch `pq-native-passkey`).

What each leg signs is the WebAuthn assertion message: authenticatorData (rpIdHash ‖ flags UP|UV ‖ signCount) ‖
SHA-256(clientDataJSON) (W3C WebAuthn Level 3, section 7.2). The ML-DSA leg is pure ML-DSA with the empty context
(RFC 9964 section 5). A libcrux ML-DSA-87 signature over that message verifies with `@noble/post-quantum` 0.7.1,
Purser's verifier, and fails with one bit changed (`firmware/cross-check.mjs`, run on 4 December 2026).

### 2.1 The two legs, bound to each other (20 December 2026, firmware and emulator; #378)

One press makes both signatures over the same clientDataJSON, and each leg's **signed** authenticator data names the
other: the authenticator extension `purser-pair` holds

```
pair = SHA-256("purser.key-pair/v1" ‖ 0x00 ‖ clientDataHash ‖ SHA-256(ES256 credential id) ‖ SHA-256(ML-DSA credential id)
               ‖ ES256 signCount ‖ ML-DSA signCount)                  (each counter 4 bytes, big-endian)

authenticatorData = rpIdHash ‖ flags (UP|UV|ED) ‖ signCount ‖ {"purser-uv": "pin", "purser-pair": h'pair'}
```

so neither signature can be paired with a leg of another approval (other client data or other counters), of another
device or of another key, and a verifier takes both or neither. The device computes it from its own two credentials
(`purser-key-core` `approval::pair_sha256`, `Confirmed::messages`); the host side is
`src/passkey/purserKeyPair.ts` (`verifyPurserKeyApproval`), which refuses, each with a test
(`test/purser-key-binding.test.ts`): one leg alone, the legs over different client data, a challenge that is not
SHA-256("purser/approve/v1" ‖ terms_sha256) of the terms, the legs swapped or checked with each other's key, a leg of
another press or another key, a leg without `purser-pair`, one changed bit, and a counter not above the last one
stored for its credential. Purser's server reads the extension map as before (`purser-uv`), so the binding is
additive: the emulator suite against the server's own code passes unchanged (`test/purser-key-emulator.test.ts`).
The enrolment binding (`pqBindHash`, which `finishPqLeg` checks) is separate and stays: it ties the two credentials to
one person once; `purser-pair` ties the two signatures of each approval to each other.

### 2.2 Counters (#322)

Each credential has its own signature counter, stored before it is used and never repeated: a new credential starts
at 0 and signs with 1; the ES256 and the ML-DSA leg of one approval carry their own credentials' values (1 and 1 on a
new pair, not 1 and 2). Firmware of 19 December 2026 and before kept one counter for the device; a credential from
then continues above that value, so no counter goes back below one a server stored. A verifier keeps the last value
per credential and refuses any value not above it (a replay, or a cloned key): `verifyPurserKeyApproval`'s `last`.

### 2.3 Attestation statement formats (#322)

| Format | When | What it proves | What it does not |
|---|---|---|---|
| `none` | Default; every credential when the host does not ask | Nothing: every property is the device's own claim | Which device made the key |
| `packed`, self (no `x5c`) | ES256 credentials, when the host lists `"packed"` first in makeCredential's `attestationFormatsPreference` (CTAP 2.2, key `0x0B`) | The new key exists and signs: `sig` = ES256 over authenticatorData ‖ clientDataHash, `alg` -7; counter 0 | Which device made it: no attestation key, so no certificate and no claim a host can check against a root |

An ML-DSA credential is never self-attested: its authenticatorData (about 2 KB) does not fit a Trussed message
(1 KB), and its possession is proven when the two keys are bound (`pqBindHash`, signed by both). Basic attestation
(`packed` with an `x5c` chain to a Purser root) needs an attestation key in a secure element, which no dev kit has;
`verifyPurserKeyAttestation` refuses an `x5c` rather than accept a chain it cannot anchor.

## 3. The native host protocol: `purser.pq-key-host/v2`

The v1 protocol (`hello`, `create`, `sign`; pq-passkey.md section 5) was written for a TPM-sealed key on the
computer, and its schemas pin `sealing: "tpm2"`. A Purser Key behind the same host is not a TPM, so it needs an
additive v2 rather than a false v1 answer. Same framing (Chrome native messaging, 32-bit length-prefixed JSON),
same base64url, same strict validation; the host forwards to the device over a CTAPHID vendor command.

| op | request | answer (ok) |
|---|---|---|
| `hello` | `{v, id, op}` | `{v, id, ok, op, host, algs: [-50, -49], sealing: "purser-key", device: {aaguid, firmware, tamper: false}}` |
| `create` | v1 fields + `class: "approval" \| "login"` | v1 answer + `class`; for `approval`, an ES256 credential and an ML-DSA credential made in one ceremony, both returned |
| `sign` | v1 fields | v1 answer, **login credentials only**; an approval credential answers `error.code: "approval_needs_terms"` |
| `approve` (new) | `{v, id, op, rpId, terms, clientDataJSON, classical: credentialId, pq: credentialId}` (terms at most 4096 bytes, canonical) | `{v, id, ok, op, classical: {authenticatorData, signature}, pq: {authenticatorData, signature}, fingerprint}` |

Errors add `not_canonical`, `cannot_show` (unknown kind or member), `challenge_mismatch`, `origin_not_allowed`,
`too_fast`, `tamper` to v1's codes; each maps one to one to `approval::ApprovalError` and `display::DisplayError`.
The host stays dumb: it never sees a seed, cannot draw on the screen and cannot press the button.

## 4. Sizes against the transports

CTAPHID carries at most 7609 bytes per message ("64 - 7 + 128 * (64 - 5) = 7609 bytes", CTAP 2.2 section 11.2.4);
the device advertises that as `maxMsgSize` in `authenticatorGetInfo`. FIPS 204 sizes: ML-DSA-65 public key 1952 and
signature 3309 bytes; ML-DSA-87 2592 and 4627 bytes. Message sizes (computed, CBOR overhead approximate):

| Message | About | Fits 7609? |
|---|---|---|
| getAssertion, ML-DSA-87 | authData 37 + signature 4627 + credential id + CBOR, about 4.8 KB | Yes |
| makeCredential, ML-DSA-87 key, packed attestation with an ES256 batch certificate | authData with a 2592-byte key, about 2.7 KB, + signature and certificate (about 1 KB, estimate), about 3.8 KB | Yes |
| makeCredential with an ML-DSA-87 attestation **and** an ML-DSA certificate | + 4627 + about 7.6 KB of certificate | **No**: about 15 KB |
| `approve` answer (ES256 + ML-DSA-87) | about 4.9 KB | Yes |
| `approve` request | terms at most 4096 + clientDataJSON about 250 + ids, at most about 4.6 KB | Yes |

So in CTAP the attestation stays ES256 (the batch key in the secure element), and a post-quantum attestation of the
device is fetched separately, in chunks, by a vendor command (`attest_pq`: an ML-DSA-87 signature by the device's
attestation key over the credential's public key hash and the firmware measurement). NFC carries the same messages
with extended-length APDUs or command chaining; BLE with the device's `maxMsgSize` and CTAP's fragmentation.

## 5. Attestation and what Purser's server can know

- **AAGUID.** Purser Key has its own AAGUID; it is not one of the PQ Authenticator's two AAGUIDs, so Purser's
  `purser-uv` rule for its own software authenticators does not apply. Proposed: the device reports
  `purser-uv: "device-fingerprint"` or `"device-pin"`, and the server accepts these from the Purser Key AAGUID only
  when the attestation verifies (below).
- **Attestation "none"** (what Purser's leg binding uses today) makes every property above the device's own claim;
  the firmware's `packed` self attestation (section 2.3) proves only that the new ES256 key signs.
  With **packed** attestation, a batch certificate chaining to a Purser Security root, and, after certification, a
  FIDO Metadata Service entry, the server can verify that a credential was made by a genuine Purser Key, with an
  approval class and no tamper flag. Until then, the server should label such a leg as it labels any other
  authenticator ("post-quantum passkey (ML-DSA-87)"), not as hardware-proven.

## 6. Plain WebAuthn, any relying party

On the standard path Purser Key is an ordinary CTAP 2.2 roaming authenticator: it reads the RP's `pubKeyCredParams`
in order and makes the first it supports among ML-DSA-65 (-49), ML-DSA-87 (-50), ES256 (-7) and EdDSA (-8), with
an RFC 9964 AKP COSE key (kty 7, alg, pub) for ML-DSA. So it works with any relying party that accepts RFC 9964 keys,
and with every other one through ES256. Whether today's browsers pass an AKP key from a **physical** USB authenticator
through to the page has not been tested (no device); Chromium passes -49 to a CTAP2 authenticator and parses the AKP
key from its virtual authenticator (measured on branch `pq-native-passkey`, pq-passkey.md section 2a).

## 7. Changes this would need elsewhere (proposed, not made)

1. The native host: `purser.pq-key-host/v2` with the Purser Key backend (section 3).
2. The extension: an `approve` route that sends terms and clientDataJSON to the host when the allow list names a
   Purser Key credential, and returns both assertions.
3. Purser's server: accept the Purser Key AAGUID's `purser-uv` values; optionally require packed attestation from it
   once a root exists; show the terms hash grouped by four on the approval page, as the device shows it.
4. Terms: carry the full IBAN (`iban`) in invoice-payment terms so the device can check it and mask the middle
   itself; with today's `account` ("IBAN ending 3000") the device shows that text as is.
