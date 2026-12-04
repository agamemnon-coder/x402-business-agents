# Purser Key: product specification

*Concept, 4 December 2026. "Must" is a requirement of the design; "target" is a number to meet, not a measurement.
Nothing here has been built.*

![Purser Key: the approval screen, front view](../renders/purser-key-display.png)

## 1. What it is for

One job: a CFO approves a payment above their limit, and nothing else in the chain (the agents, the browser, the
computer, Purser's server, the network) can change what is approved. Purser's server already refuses any payment
whose terms do not hash to what was signed (CLAUDE.md, invariants 1 and 2). The device adds the half the server
cannot see: that the person saw those exact terms.

It is also an ordinary FIDO2 security key (sign-in to any site), and a post-quantum one: it makes ML-DSA credentials
for any relying party that accepts RFC 9964 keys.

## 2. Hardware

| | Specification |
|---|---|
| Size, weight | 86 x 52 x 9.5 mm, about 45 g (targets) |
| Enclosure | Anodised 6000-series aluminium unibody, cover glass on top; Purser Security mark laser-etched on the back |
| Display | Own trusted display: e-paper, 2.7-inch class, 264 x 176, front-lit (the dev-kit module is 264 x 176, [Waveshare](https://www.waveshare.com/2.7inch-e-paper-hat.htm)). E-paper keeps its last image with no power, so a payment stays readable while the device thinks; a small OLED is the fallback where refresh speed matters more than daylight reading |
| Confirm | A physical confirm switch under the fingerprint sensor: the person rests a finger and presses through. Fingerprint match and press are one gesture |
| Fingerprint | Capacitive sensor, match on the device, templates never leave it; the PIN replaces it where there is no enrolled finger or the person prefers it |
| Interfaces | USB-C (CTAP 2.2 over USB HID), NFC (CTAP over ISO 14443), Bluetooth LE (CTAP over BLE) |
| Power | USB or a small Li-ion cell (about 150 mAh, estimate) for BLE and for NFC signing: an NFC field alone may not power an e-paper refresh plus an ML-DSA signature (to be measured) |
| Status | A thin light ring around the sensor: off, waiting for a touch, signed, refused |
| Tamper evidence | Tamper mesh over the MCU and secure element, a tamper-evident label across the seam, and the secure element's own sensors (section 7) |

The radio problem is real: aluminium blocks NFC and BLE. The NFC coil sits under the cover glass around the display,
on a ferrite sheet, and the BLE antenna at the glass end ([docs/05-industrial-design.md](05-industrial-design.md)).

## 3. What the screen shows, and the rule that makes it trustworthy

For an approval the screen shows, from the canonical terms bytes themselves (`display::screen_for`):

| Field | Shown as | Check on the device |
|---|---|---|
| Payee | In full, wrapped over two lines if needed, never cut (at most 70 characters) | Plain text, no escapes |
| Account | IBAN in groups of four, first and last four shown, middle masked: `DE89 •••• •••• •••• ••30 00` | Shape and ISO 13616 mod-97 check; a wrong IBAN is refused |
| Amount and currency | `EUR 1,850.00` | A two-decimal string (integer cents), a three-letter currency |
| Conversion | What is sold, on its own page (`GBP 1,600.00`), when the terms convert | As the amount |
| Payee check | `Name check: match` (v2 terms); `NO MATCH` in large type | One of Purser's four results |
| Terms fingerprint | First 8 bytes of terms_sha256, `0f2b c96f 21a3 10d8` | Computed on the device from the bytes it shows |
| Relying party | `Purser Cloud`, from the RP the credential is bound to | RP ID and origin checked against the device's policy |

**The rule.** The device hashes the bytes it shows and nothing else, so there is no second copy to disagree with:

1. The terms must be RFC 8785 canonical JSON exactly as Purser hashes them (`src/lib/terms.ts`); the device checks
   canonical form rather than re-serializing (`jcs::check_canonical`). Whitespace, out-of-order members, numbers,
   or an escape JCS would not write: refused.
2. terms_sha256 = SHA-256(those bytes); challenge = SHA-256("purser/approve/v1" ‖ terms_sha256)
   (`src/lib/challengeDomain.ts`). The browser's clientDataJSON must carry exactly that challenge, type
   `webauthn.get`, an allowed Purser origin, and not be cross-origin. One cent changed between the browser and the
   device: the challenge no longer matches, refused (tested: `refuses_one_cent_changed_after_the_screen`).
3. Every member of the terms must be one the device knows how to show or knows to be informational (an allow-list
   per kind). A new member Purser adds later is refused until a firmware update teaches the device what it means. A
   kind the device cannot render (only `invoice_payment` in the first firmware) is refused.
4. The press counts only after the screen finished drawing and has been up for 1.5 s (`MIN_READ_MS`), so a press
   already under way when the screen changed confirms nothing.
5. One confirmation yields exactly one signature per leg (`Confirmed::sign_both` consumes it).

What the device cannot check: whether the payee is the right supplier, whether the invoice is genuine, or the time
(it has no trusted clock: it shows `expires_at`, Purser enforces it). Those stay with the person and with Purser's
server.

Purser's phone approval page already shows the full terms hash with its first 8 hex characters in bold
(`src/approve/client.ts`); the device's first two groups are those same 8 characters, so the CFO can compare the two
screens when in doubt. Grouping the page's hash in fours, as the device does, would make that easier (not changed
here).

## 4. Signatures

| Use | Algorithm | Where the key lives |
|---|---|---|
| Classical leg, today's WebAuthn and Purser's hardware passkey | ES256 (COSE -7), the one Purser's verifier and every relying party accept; EdDSA (-8) offered for other relying parties (Purser's server does not list -8 today, `PASSKEY_ALGORITHMS` in `src/passkey/mlDsa.ts`) | Secure element |
| Post-quantum leg | ML-DSA-65 (-49) or ML-DSA-87 (-50), RFC 9964 AKP keys, pure ML-DSA with the empty context | Seed sealed by the secure element; signing in the MCU's secure world (v1) or in the secure element (v2) |
| Device attestation | ES256 batch attestation (a certificate per batch of devices, as FIDO expects for privacy), plus an ML-DSA attestation over a vendor command (section 5 of [03-protocol.md](03-protocol.md)) | Secure element |
| Firmware and updates | SLH-DSA-SHA2-192s (FIPS 205), the scheme Purser's releases already use for `SHA256SUMS` (docs/security/post-quantum.md); ECDSA P-256 beside it while the boot ROM can only check classical signatures | The release key never on the device; its public key hash in the boot ROM's fuses |

**Hybrid in one ceremony.** For a Purser approval the device holds both credentials of the CFO (the ES256 hardware
passkey and the ML-DSA leg), shows the terms once, takes one touch and press, and returns two assertions over the same
challenge, each with its own counter. Purser's server takes them exactly as the leg work in progress on branch `pq-native-passkey` takes a
platform passkey plus a leg (`{ terms_sha256, credential, pq }`, docs/security/pq-passkey.md there), and the
execution guard re-verifies both before any transfer.

Both legs on one device share its fate if the device itself is broken; the hybrid protects against a broken
algorithm (a quantum computer against ES256, a flaw in ML-DSA), not against a broken device. A company that wants two
independent devices keeps the platform passkey as the classical leg and enrols Purser Key as the ML-DSA leg only.

## 5. Boot and updates

- **Secure boot.** The MCU's immutable boot code verifies the first-stage loader; the loader verifies the firmware
  image with SLH-DSA-SHA2-192s **and** ECDSA P-256, both must verify. Cost on a Cortex-M4 per pqm4: SPHINCS+-SHA2-192s
  verification about 13.5 million cycles with 3.7 KB of stack (the round-3 parameter set FIPS 205 standardised as
  SLH-DSA-SHA2-192s, so close to but not exactly the final algorithm), about 0.1 s at 128 MHz (computed from pqm4's
  cycles, not measured).
- **Anti-rollback.** A monotonic counter in the secure element (or MCU one-time-programmable fuses): an image whose
  security version is lower than the counter is refused; the counter moves forward only after the new image has
  booted and passed its self-test (an ML-DSA sign-and-verify and an ES256 one).
- **Transparent builds.** Every release built reproducibly from a pinned lock file (as `firmware/purser-key-core`
  does now), its hash logged in a public transparency log (Purser already logs release attestations in Sigstore
  Rekor), so anyone can rebuild an image and check that the device runs it.
- **Updates never touch keys.** Credentials, seeds and the PIN state survive an update only because they are sealed
  by the secure element, which the firmware cannot read out.

## 6. PIN and user verification

- PIN of 6 to 63 characters, entered on the host and sent under CTAP's PIN/UV protocol, or entered on the device's
  screen with the sensor ring as a wheel (no host involved, for a host the CFO does not trust).
- **Hardware retry counter**: 8 tries at most (CTAP 2.2 section 6.5.2.3: "Authenticators MUST allow no more than 8
  retries"), kept in the secure element; the try is spent before the PIN is compared, so cutting the power on a wrong
  PIN does not give a try back (`pin::verify`, tested). At 0 the PIN is blocked; only a reset, which erases every
  credential, makes the device usable again.
- Fingerprint: CTAP's uvRetries counter, then the PIN.

## 7. Tamper evidence

Evidence, not proof against a laboratory: a tamper-evident label across the glass-to-case seam with a printed serial;
a tamper mesh over the MCU and secure element wired to the secure world (an open circuit erases the seed wrapping key
in the secure element); the MCU's tamper detectors (the nRF54L series lists tamper detection); the secure element's own
light, voltage and temperature sensors. The device shows a tamper flag on its screen at boot and in its attestation,
so Purser's server can refuse an approval from a device that reports one. Physical attack resistance is a
certification question: [06-threat-model-and-certification.md](06-threat-model-and-certification.md).

## 8. What it is not

- Not a wallet and not a general signing device: it signs FIDO assertions, and for Purser only terms it can show.
- Not a replacement for Purser's server checks: the execution guard, the limits, four eyes and the payee check stay
  where they are; the device adds the person's sight of the terms.
- Not a way around a coerced CFO: [06-threat-model-and-certification.md](06-threat-model-and-certification.md),
  "Coercion".
