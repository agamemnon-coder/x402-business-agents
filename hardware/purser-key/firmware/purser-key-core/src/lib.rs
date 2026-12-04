//! Purser Key: what the approval device checks before it signs, as plain `no_std` Rust with no hardware in it.
//!
//! A skeleton (hardware/purser-key/docs/04-dev-kit.md): no USB, BLE, NFC, display driver or secure element here.
//! What is here is the part that decides whether to sign, so that it can be tested on a laptop and compiled for the
//! Cortex-M33 (`thumbv8m.main-none-eabihf`) and Cortex-M4F (`thumbv7em-none-eabihf`) unchanged:
//!
//! - [`jcs`]: the terms arrive as RFC 8785 (JCS) canonical JSON, exactly the bytes Purser hashes; anything that is not
//!   canonical, or holds a number, is refused, so the bytes shown are the bytes hashed.
//! - [`approval`]: terms_sha256, the approval challenge SHA-256("purser/approve/v1" ‖ terms_sha256), the browser's
//!   clientDataJSON checked against it, and the bytes a WebAuthn assertion signs. Signing needs a [`approval::Confirmed`],
//!   which only [`approval::Shown::confirm`] makes, after the screen was drawn and the person touched and pressed.
//! - [`display`]: what the screen says: payee, IBAN with the middle masked (mod-97 checked), amount in integer cents,
//!   currency, and the terms-hash fingerprint.
//! - [`pin`]: a PIN retry counter that is spent before the PIN is compared (8 tries, CTAP 2.2 section 6.5.2.3).
//! - `mldsa` (feature `ml-dsa`): the ML-DSA leg via libcrux, pure ML-DSA with the empty context (RFC 9964 section 5).
//!
//! Test money only: the sample terms in the tests are fictional.
#![no_std]
#![forbid(unsafe_code)]
#![deny(missing_docs)]

#[cfg(test)]
extern crate std;

pub mod approval;
pub mod display;
pub mod jcs;
#[cfg(feature = "ml-dsa")]
pub mod mldsa;
pub mod pin;
