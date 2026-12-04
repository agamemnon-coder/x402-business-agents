//! ML-DSA (FIPS 204) signature verification, and nothing else, from Cryspen's libcrux-ml-dsa, built for
//! wasm32-unknown-unknown so Node and Cloudflare Workers can run it as a second, independent ML-DSA verifier beside
//! @noble/post-quantum. What is formally verified, in the crate's own words (README of 0.0.12): "The portable and
//! AVX2 code for field arithmetic, NTT polynomial arithmetic, and serialization is formally verified using hax and
//! F*." Not the whole verification algorithm: see docs/security/libcrux-wasm.md.
//!
//! The interface is a plain C ABI over one fixed buffer in linear memory (no wasm-bindgen, no imports):
//!   buf() -> pointer     the start of a BUF_LEN-byte buffer the caller writes into:
//!                        public key || message || context || signature, back to back
//!   buf_len() -> usize   BUF_LEN
//!   verify(level, pk_len, msg_len, ctx_len, sig_len) -> i32
//!                        1 the signature verifies (pure ML-DSA, the given context string),
//!                        0 it does not, -1 a length is wrong for the level, -2 the inputs do not fit the buffer,
//!                        -3 an unknown level.
//! Verification takes no randomness and no secret; nothing here signs or holds a key.
//! See docs/security/libcrux-wasm.md.

use libcrux_ml_dsa::{ml_dsa_44, ml_dsa_65, ml_dsa_87};
use libcrux_ml_dsa::{MLDSASignature, MLDSAVerificationKey};

const BUF_LEN: usize = 65536;
static mut BUF: [u8; BUF_LEN] = [0u8; BUF_LEN];

#[no_mangle]
pub extern "C" fn buf() -> *mut u8 {
    core::ptr::addr_of_mut!(BUF) as *mut u8
}

#[no_mangle]
pub extern "C" fn buf_len() -> usize {
    BUF_LEN
}

fn arr<const N: usize>(b: &[u8]) -> Option<[u8; N]> {
    b.try_into().ok()
}

fn check<const PK: usize, const SIG: usize>(
    pk: &[u8],
    msg: &[u8],
    ctx: &[u8],
    sig: &[u8],
    f: fn(&MLDSAVerificationKey<PK>, &[u8], &[u8], &MLDSASignature<SIG>) -> bool,
) -> i32 {
    match (arr::<PK>(pk), arr::<SIG>(sig)) {
        (Some(k), Some(s)) if ctx.len() <= 255 => {
            if f(&MLDSAVerificationKey::new(k), msg, ctx, &MLDSASignature::new(s)) { 1 } else { 0 }
        }
        _ => -1,
    }
}

#[no_mangle]
pub extern "C" fn verify(level: u32, pk_len: usize, msg_len: usize, ctx_len: usize, sig_len: usize) -> i32 {
    let total = pk_len.checked_add(msg_len).and_then(|x| x.checked_add(ctx_len)).and_then(|x| x.checked_add(sig_len));
    let total = match total {
        Some(t) if t <= BUF_LEN => t,
        _ => return -2,
    };
    // SAFETY: single-threaded wasm; the caller wrote `total` bytes into BUF before this call and does not touch it
    // until the call returns.
    let all: &[u8] = unsafe { core::slice::from_raw_parts(core::ptr::addr_of!(BUF) as *const u8, total) };
    let (pk, rest) = all.split_at(pk_len);
    let (msg, rest) = rest.split_at(msg_len);
    let (ctx, sig) = rest.split_at(ctx_len);
    match level {
        44 => check::<1312, 2420>(pk, msg, ctx, sig, |k, m, c, s| ml_dsa_44::portable::verify(k, m, c, s).is_ok()),
        65 => check::<1952, 3309>(pk, msg, ctx, sig, |k, m, c, s| ml_dsa_65::portable::verify(k, m, c, s).is_ok()),
        87 => check::<2592, 4627>(pk, msg, ctx, sig, |k, m, c, s| ml_dsa_87::portable::verify(k, m, c, s).is_ok()),
        _ => -3,
    }
}
