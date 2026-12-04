// Purser's per-payment STARK (docs/security/stark-proofs.md): a Winterfell AIR proving that an executed payment met its
// tenant's committed policy, without the payment's amount, currency, payee or the policy itself in the proof's public
// inputs. Hash-based throughout (Rescue Prime in the trace, SHA3-256 for the commitments and Fiat–Shamir): no lattice
// or elliptic-curve assumption.
#![no_std]
// No unsafe code; the WASM exports' #[no_mangle] is the one exception the lint counts (crate::wasm).
#![deny(unsafe_code)]

extern crate alloc;
#[cfg(any(feature = "prove", target_arch = "wasm32"))]
extern crate std;

pub mod air;
pub mod rescue;
pub mod statement;
pub mod verify;

#[cfg(feature = "prove")]
pub mod prover;

#[cfg(target_arch = "wasm32")]
#[allow(unsafe_code)]
mod wasm;

#[cfg(all(test, feature = "prove"))]
mod tests;
