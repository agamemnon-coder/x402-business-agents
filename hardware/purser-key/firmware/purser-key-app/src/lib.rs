//! Purser Key: the authenticator, as a Trussed app (the structure of the Nitrokey 3's FIDO app): it holds no key
//! itself, only Trussed key ids; P-256 keys are made and used by Trussed's P-256 mechanism, ML-DSA keys by the
//! Purser ML-DSA backend ([`ext`], [`backend`]), and every secret stays in the Trussed keystore.
//!
//! - [`authenticator`]: the CTAP2-style commands (getInfo, makeCredential, getAssertion with the Purser approval
//!   extension, a clientPIN subset) and the decision to sign, from `purser-key-core`.
//! - [`panel`]: what the app needs from the hardware it does not own through Trussed: the e-paper panel and the
//!   confirm button (on the product, secure-world peripherals; in the emulator, a frame buffer and a pipe).
//!
//! Test money only.
#![no_std]
#![forbid(unsafe_code)]
#![deny(missing_docs)]

#[cfg(test)]
extern crate std;

pub mod authenticator;
#[cfg(feature = "backend")]
pub mod backend;
pub mod ctap;
pub mod ext;
mod hmac;
pub mod panel;
mod state;
