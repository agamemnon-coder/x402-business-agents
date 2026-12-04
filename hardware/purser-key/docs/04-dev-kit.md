# Purser Key: the dev-kit path

*4 December 2026. What the owner can put on a desk now, from generic off-the-shelf parts. Prices are approximate EU
retail **estimates** from memory of typical listings, not quotes: check before buying. Nothing here was assembled or
flashed.*

## 1. Two kits

| | Kit A: nRF52840 (start here) | Kit B: STM32U5 Nucleo (secure-world work) |
|---|---|---|
| Board | Nordic nRF52840 DK (or the nRF52840 Dongle): Cortex-M4 64 MHz with FPU, 1 MB flash, 256 KB RAM, USB 2.0, NFC, Bluetooth LE | An STM32U5 Nucleo-144 board (STM32U575/585 class): Cortex-M33 160 MHz with TrustZone |
| Why | What OpenSK and the Nitrokey 3 (NK3AM) run on; OpenSK's hybrid Dilithium ran on this chip; pqm4's Cortex-M4 numbers apply directly | TrustZone, to build the secure-world split (screen, sensor, switch, ML-DSA) before the nRF54 part is on a board |
| Lacks | TrustZone (Cortex-M4) | Radio; NFC and BLE need a second board |
| Estimate | DK about EUR 45 to 60; Dongle about EUR 10 to 15 | about EUR 25 to 40 |

Then, the product's MCU class: an nRF54LM20A development kit when one is in hand (512 KB RAM, high-speed USB, BLE,
TrustZone), to measure ML-DSA and the stacks on the real core.

## 2. Parts list (generic)

| Part | Spec | Estimate (EUR) |
|---|---|---|
| E-paper module | 2.7-inch, 264 x 176, SPI, with driver board (the Waveshare 2.7-inch HAT is one) | 15 to 25 |
| Confirm button | A tactile switch with a long travel, or a big arcade-style momentary button for the bench | 2 to 5 |
| Fingerprint sensor (optional) | A UART capacitive module that matches on the module (generic "capacitive fingerprint module") | 20 to 40 |
| Secure element board | NXP EdgeLock SE050 evaluation board (Arduino-header style, I2C) | 25 to 40 |
| Wiring | Jumper wires, a breadboard, a USB-C cable, a small Li-Po cell with a charger board for the BLE tests | 15 to 25 |
| Enclosure (optional) | A 3D-printed shell from the dimensions in [05-industrial-design.md](05-industrial-design.md) | 10 to 30 |
| **Total** | Kit A with the SE board and a fingerprint module | **about 130 to 200** |

Wiring for Kit A: e-paper on SPI (SCK, MOSI, CS, DC, RST, BUSY), the SE050 board on I2C (SDA, SCL, plus its enable
pin), the button on a GPIO with a pull-up, the fingerprint module on a UART; power from USB.

A bench prototype is for the protocol, the screen and the code, not for security claims: the parts are loose, the
debug port is open, and the nRF52840 has no secure world.

## 3. Firmware plan

| Stage | What | Crates (pinned exactly in each firmware's lock file) |
|---|---|---|
| 0, done here | `purser-key-core`: canonical terms, challenge, screen, confirmation, PIN counter, ML-DSA-87 leg; host tests; builds for Cortex-M33 and M4F | `sha2 =0.11.3`, `subtle =2.6.1`, `libcrux-ml-dsa =0.0.12` (features `mldsa65`, `mldsa87`); Rust 1.97.0 |
| 0b, done here (4 Dec) | The firmware emulator: `purser-key-app` on Trussed 0.2.1 (ES256 in Trussed, ML-DSA in a Purser backend), CTAP2-style commands with the Purser extension, the screen for e-paper and the Cardputer's TFT as PNG, a host bridge and server tests ([docs/security/purser-key.md](../../../docs/security/purser-key.md)) | `trussed =0.2.1`, `embedded-graphics =0.8.2`, `zeroize =1.9.2`; Rust 1.97.0 |
| 1a, next | M5Stack Cardputer (ESP32-S3, 240 × 135 TFT): the core and app over USB HID, a keyboard key as the button; measure ML-DSA-65 stack and time on the board | A HAL for the ESP32-S3; versions chosen when the binary is written |
| 1 | A bench binary for Kit A: CTAP over USB HID with the Purser vendor command, the e-paper drawn from `Screen`, the button, ML-DSA-87 in software; no secure element yet | A Trussed-based FIDO app (the Nitrokey 3 firmware's structure) or OpenSK as a library; `embedded-hal` 1.x; an e-paper driver crate; versions chosen and pinned when the binary is written, not before |
| 2 | The SE050 behind Trussed's secure-element backend: ES256 credentials, the attestation key, the seed-wrapping key, the PIN counter (`pin::CounterStore`) | Trussed's SE050 backend, as used by the Nitrokey 3 firmware |
| 3 | The secure-world split on Kit B (STM32U5): screen, switch and ML-DSA in the secure world, USB in the non-secure one | Trusted Firmware-M style partitioning, or a Rust secure/non-secure pair |
| 4 | nRF54LM20A board: the product's MCU, BLE and NFC, measured ML-DSA timing and RAM, power for the e-paper and signing on NFC | Nordic's nRF Connect SDK for the radio stack, or a Rust HAL when one supports the part |
| 5 | Masked ML-DSA, lab side-channel tests, reproducible builds with SLH-DSA-signed images, anti-rollback | - |

Only stages 0 and 0b are code in this repository, because they are the only ones that can be checked here: `cargo test`
on the host, and `cargo check` for both targets ([../firmware/README.md](../firmware/README.md)). A board binary that has
never met its board would be code nobody has run; it is not added.

## 4. What to measure first on Kit A

1. ML-DSA-87 sign time and stack with libcrux on the nRF52840, against pqm4's Cortex-M4 `m4f` figures (7.95 M cycles
   average, 107,892 bytes of stack).
2. Whether the BLE and USB stacks plus ML-DSA-87 fit in 256 KB, or whether `m4fstack` is needed.
3. E-paper full refresh time for the approval screen, and its energy, to size the battery and to decide on a partial
   refresh for the "signed" state.
4. The round trip extension -> native host -> device -> both assertions -> Purser's local server (the end-to-end
   test on branch `pq-native-passkey` with the device in place of the software leg).
