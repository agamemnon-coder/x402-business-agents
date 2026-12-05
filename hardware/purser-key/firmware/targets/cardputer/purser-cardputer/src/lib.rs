//! The Purser Key on the M5Stack Cardputer (ESP32-S3, 240 × 135 TFT, keyboard, USB-C): the parts between the board
//! and the Purser Key's core (`purser-key-core`, the decision to sign, unchanged), kept free of any board crate so
//! they run and are tested on the host:
//!
//! - [`ctaphid`]: the FIDO CTAPHID transport over 64-byte USB HID reports (CTAP 2.1, section 11.2.4): framing,
//!   reassembly with every limit, the channel, and the Purser vendor command;
//! - [`button`]: the confirm key, held at least 1.5 s, pressed only after the terms are on the screen;
//! - [`keys`]: what a Cardputer key means here (confirm, cancel, a PIN digit) and the PIN entry, never echoed;
//! - [`panel`]: the core's one-bit layout on the colour TFT, and the label every screen carries.
//!
//! **Dev kit, no secure element.** The keys live in the ESP32-S3's flash (encrypted only once the owner burns flash
//! encryption, irreversibly); no PIN counter in hardware, no attestation key. A Purser Key on this board is for test
//! money, as `docs/security/purser-key.md` says.
#![no_std]
#![forbid(unsafe_code)]

pub mod button;
pub mod ctaphid;
pub mod keys;
pub mod panel;

/// The Cardputer's AAGUID, as Purser labels it (`src/passkey/pqLegGuard.ts`, "purser-key-cardputer").
pub const AAGUID: [u8; 16] =
    [0x6b, 0x02, 0x5f, 0x82, 0x4b, 0x65, 0x42, 0xc3, 0x97, 0x80, 0x77, 0x55, 0x78, 0xea, 0xf1, 0xe6];
/// What the device says it is, on every screen and in the README.
pub const LABEL: &str = "Purser Key (Cardputer, dev kit)";
pub const NO_SECURE_ELEMENT: &str = "DEV KIT - NO SECURE ELEMENT";
