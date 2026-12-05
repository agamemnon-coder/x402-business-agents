# The Purser Key on the M5Stack Cardputer: a USB FIDO2 dev key

**Dev kit, no secure element.** The owner's M5Stack Cardputer (ESP32-S3, 240 × 135 TFT, keyboard, USB-C) as a USB
FIDO2 authenticator for development and test money: the Purser Key's core decides what to sign
(`purser-key-core`, unchanged), the TFT shows the exact terms, a key of the keyboard confirms
([docs/security/purser-key.md](../../../../../docs/security/purser-key.md), "Toward the first hardware prototype"). Its
keys rest in the ESP32-S3's flash (encrypted only after the owner burns flash encryption, irreversibly), with no PIN
counter in hardware and no attestation key: never a CFO's key for real money. Its AAGUID `6b025f82-…-775578eaf1e6`
is labelled by Purser as "Purser Key (Cardputer, dev kit)" (src/passkey/pqLegGuard.ts), so its legs say so.

## What is here, and what is not yet

| Piece | Where | Status (5 December 2026) |
|---|---|---|
| CTAPHID over 64-byte USB HID reports: framing, reassembly with every limit (7609 bytes, sequence, channel), the Purser vendor command `0xd0` | `purser-cardputer/src/ctaphid.rs` | written, host-tested |
| The confirm key: Enter held ≥ 1.5 s, pressed only after the terms are shown; Esc cancels | `src/button.rs`, `src/keys.rs` | written, host-tested |
| PIN entry on the keyboard, never drawn (one dot per digit), wiped on drop | `src/keys.rs` | written, host-tested |
| The core's one-bit layout on the RGB565 TFT; a fixed strip "DEV KIT - NO SECURE ELEMENT" on every screen | `src/panel.rs` | written, host-tested |
| The board glue: esp-hal's USB OTG HID device, the ST7789 TFT on SPI, the keyboard matrix scan, flash storage | not written | needs the Xtensa toolchain to compile; see below |

Why the glue is not here: the Xtensa Rust toolchain (`espup install`: the esp Rust fork, its LLVM and GCC) needs
about 2 GB, more than the build machine had free (3.2 GB, the rest of the branch included), and its download was
refused here before (purser-key.md, "M5Stack Cardputer"). Board glue that was never compiled would be a guess; the
pins and the panel controller are to be taken from M5Stack's Cardputer schematic when it is written, not from here.

## Build and flash, on the owner's machine

```sh
# Host tests (no toolchain needed):
cd hardware/purser-key/firmware/targets/cardputer/purser-cardputer
cargo test

# The Xtensa toolchain and the flasher (once; about 2 GB):
cargo install espup --locked
espup install                    # writes ~/export-esp.sh
. ~/export-esp.sh
cargo install espflash --locked

# The device image (once the board glue exists, as a binary target of this crate):
cargo +esp build --release --target xtensa-esp32s3-none-elf -Zbuild-std=core
espflash board-info --chip esp32s3                       # the board answers over USB
espflash flash --chip esp32s3 --monitor target/xtensa-esp32s3-none-elf/release/purser-cardputer
```

If `espflash` cannot reach the board, put it in download mode as M5Stack's Cardputer documentation describes. Do not
burn eFuses (secure boot v2, flash encryption in release mode, JTAG off) on a board you will keep developing on:
each step is irreversible (purser-key.md lists them).

## Owner's checklist on the board

1. `cargo test` here passes (9 tests).
2. After the glue: the board enumerates as a FIDO HID device (`fido2-token -L` lists it); the TFT shows the label strip.
3. A WebAuthn registration and an assertion at Purser's staging origin, with the terms on the TFT and Enter held.
4. ML-DSA-65 signing's stack, time and power measured on the ESP32-S3 (the Cortex-M33 figures do not carry over).
5. On Purser OS: the vault's prompt user owns its hidraw (udev's `303a` rule) only once the owner adds the board's
   exact product id and serial; USBGuard allows it only after `purser-usb-enrol` (it is an ESP32 vendor id, shared by
   every ESP32 board, so it is never allowed by vendor alone).
