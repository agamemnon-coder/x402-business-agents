# Purser Key

**Purser Security's own approval device for a CFO: it shows the payment on its own screen and signs only what it
shows, with a classical and a post-quantum signature in one touch.** The successor to the ThinkPad appliance prototype
(the image on branch `security-appliance`, `appliance/`): the same idea, that the approval happens on hardware Purser
trusts rather than on the computer the money moves through, in a device that fits in a pocket.

*4 December 2026. A design, not a product: the device shown here has not been built, certified or tested. Its firmware first ran on
a development key, a SoloKeys Solo 2 Hacker, on 19 December 2026: 11 of 12 checks passed ([record](../../docs/runs/2026-12-19-purser-key-solo2-hardware.md)). Prices and
sizes marked as estimates are estimates. Test money only: the screen in the renders shows fictional test data.*

![Purser Key, concept render: an anodised aluminium device with an e-paper screen showing a sample approval of EUR 1,850.00 to Demo Supplier GmbH, and a fingerprint sensor; a second device behind it shows the etched Purser Security mark](renders/purser-key-hero.png)

## Why a device

Purser's approval today is a passkey: the CFO's Face ID signs SHA-256("purser/approve/v1" ‖ terms_sha256), and the
execution guard pays only the terms whose hash matches (CLAUDE.md, invariants 1 and 2). Two gaps remain, and both are
physical:

1. **What you see is what you sign.** The phone or browser that shows the terms is the same computer that could lie
   about them. A device with its own screen, driven only by its own secure firmware, closes that: the screen is drawn
   from the very bytes that are hashed, and the device refuses to sign anything it cannot show
   ([firmware/purser-key-core](firmware/purser-key-core/src/approval.rs)).
2. **Post-quantum approvals.** Platform passkeys are ES256 only (docs/security/post-quantum.md). Purser already
   verifies ML-DSA passkeys (RFC 9964, `src/passkey/mlDsa.ts`), and work in progress on branch `pq-native-passkey`
   requires an ML-DSA leg beside the hardware passkey. Purser Key makes both legs in one ceremony, in hardware.

## What is here

| | |
|---|---|
| [docs/01-product-spec.md](docs/01-product-spec.md) | What the device is and does: display, sensor, button, radios, signatures, boot, updates, PIN, tamper evidence |
| [docs/02-architecture.md](docs/02-architecture.md) | Two architectures with feasibility from datasheets and benchmarks, and the one recommended |
| [docs/03-protocol.md](docs/03-protocol.md) | The approval channel, the hybrid ceremony, message sizes, and compatibility with Purser's PQ key host protocol and plain WebAuthn |
| [docs/04-dev-kit.md](docs/04-dev-kit.md) | What the owner can build now from off-the-shelf parts, and the firmware plan |
| [docs/05-industrial-design.md](docs/05-industrial-design.md) | Materials, dimensions, the renders and how they were made |
| [docs/06-threat-model-and-certification.md](docs/06-threat-model-and-certification.md) | Threats (evil maid, supply chain, side channels, coercion), FIDO and Common Criteria/EUCC paths, BOM and MVP batch estimates |
| [docs/sources.md](docs/sources.md) | Every source opened for this design, with what was taken from it |
| [firmware](firmware/README.md) | The firmware, runnable as an emulator ([docs/security/purser-key.md](../../docs/security/purser-key.md)): `purser-key-core` (`no_std`: canonical terms, untrusted text, the screen for e-paper and TFT, the challenge, the confirmation, the counters, ML-DSA-65/87), `purser-key-app` (the authenticator on Trussed, with an ML-DSA backend), `purser-key-emulator` (on a computer, screens as PNG) |
| [renders/emulator](renders/emulator) | The emulator's screens at 3×, drawn by the firmware from the fixtures beside them |
| [renders](renders) | The product renders (three.js, PBR) and the exploded view (SVG), with their sources |

## The recommendation, in one paragraph

An application MCU with TrustZone and enough RAM for ML-DSA-87 (Nordic nRF54LM20A class: Cortex-M33, 512 KB RAM,
Bluetooth LE, high-speed USB, a crypto engine with side-channel leakage protection) runs the screen, the sensor, the
button and ML-DSA in its secure world, **plus** a certified secure element that holds the attestation key, the PIN
retry counter and the key that wraps the ML-DSA seeds. Version 2 moves ML-DSA itself into a secure element once one
with a certified ML-DSA can be bought in small quantities (Infineon's SLC27 has a Common Criteria EAL6+ certified
library with ML-DSA; NXP has announced dedicated PQC hardware in its next secure elements). Firmware: Rust, on the
Trussed/Nitrokey stack, with libcrux's formally verified ML-DSA and a masked implementation before any product
claim. Reasons and alternatives: [docs/02-architecture.md](docs/02-architecture.md).

## Checked here

The firmware emulator (4 December 2026, software only): `cargo test --workspace` in `firmware/` and
`npx vitest run test/purser-key-emulator.test.ts` pass; what they prove, the RAM and size figures and what only
hardware gives are in [docs/security/purser-key.md](../../docs/security/purser-key.md). Earlier, for the core:

- `cargo test --features ml-dsa` in `firmware/purser-key-core`: 14 tests and 1 compile-fail doctest pass (Rust 1.97.0).
- `cargo check --features ml-dsa` for `thumbv8m.main-none-eabihf` (Cortex-M33) and `thumbv7em-none-eabihf`
  (Cortex-M4F): both build; `cargo clippy --all-targets` is clean.
- The sample terms are canonical under Purser's own JCS function, and their hash and challenge match Node's crypto.
- An ML-DSA-87 signature made by the crate (libcrux 0.0.12) over the approval message verifies with
  `@noble/post-quantum` 0.7.1, the library Purser's server uses, and is refused with one bit changed
  ([firmware/cross-check.mjs](firmware/cross-check.mjs)).

Not checked: anything on hardware. No board was flashed, no timing or power was measured, no side-channel test was
run.
