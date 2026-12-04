//! Purser Key: what the approval device checks before it signs, what it draws, and the bytes it signs, as plain
//! `no_std` Rust with no hardware and no allocator in it, so it runs unchanged on a laptop (the emulator, the tests)
//! and on a Cortex-M33 (`thumbv8m.main-none-eabihf`) or Cortex-M4F (`thumbv7em-none-eabihf`).
//!
//! - [`jcs`]: the terms arrive as RFC 8785 (JCS) canonical JSON, exactly the bytes Purser hashes; anything that is not
//!   canonical, or holds a number, is refused, so the bytes shown are the bytes hashed.
//! - [`sanitize`]: untrusted text on the screen: control and bidi characters refused, lookalikes flagged visibly,
//!   long names cut visibly.
//! - [`display`]: what the screen says: payee, IBAN with the middle masked (mod-97 checked), amount in integer cents,
//!   currency, and the ends of terms_sha256.
//! - [`render`]: the 250 × 122 1-bit e-paper screen, drawn with `embedded-graphics`.
//! - [`approval`]: terms_sha256 recomputed from the shown bytes, the challenge SHA-256("purser/approve/v1" ‖ it), the
//!   browser's clientDataJSON checked against it, and the bytes each leg signs. Signing needs a
//!   [`approval::Confirmed`], which only [`approval::Shown::confirm`] makes, after the screen was drawn and a verified
//!   person pressed.
//! - [`webauthn`], [`cbor`]: authenticatorData, COSE keys (EC2, RFC 9964 AKP), and the CBOR CTAP2 speaks.
//! - [`counter`]: the signature counter, stored before each use, never repeated.
//! - [`pin`]: a PIN retry counter that is spent before the PIN is compared (8 tries, CTAP 2.2 section 6.5.2.3).
//! - `mldsa` (feature `ml-dsa`): ML-DSA-65 and -87 via libcrux, pure ML-DSA with the empty context (RFC 9964).
//!
//! Test money only: the sample terms in the tests are fictional.
#![no_std]
#![forbid(unsafe_code)]
#![deny(missing_docs)]

#[cfg(test)]
extern crate std;

pub mod approval;
pub mod cbor;
pub mod counter;
pub mod display;
pub mod jcs;
#[cfg(feature = "ml-dsa")]
pub mod mldsa;
pub mod pin;
pub mod render;
pub mod sanitize;
pub mod webauthn;
