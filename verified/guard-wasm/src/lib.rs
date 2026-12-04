//! The guard core as WebAssembly (no wasm-bindgen, no imports). The host asks for an input buffer (`input`), writes
//! UTF-8 JSON (purser-guard-io's GuardIn) into it, calls `run(1)`, and reads the JSON answer (GuardOut) from
//! `output_ptr()`, `run`'s return value being its length. One call at a time. Loaded by src/verified/guardCore.ts,
//! pinned by SHA-256.
// No unsafe code besides the three exported symbols (#[no_mangle], which Rust counts as unsafe).

use std::cell::RefCell;

thread_local! {
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// A buffer of `len` bytes for the next call's input; its address in linear memory.
#[no_mangle]
pub extern "C" fn input(len: u32) -> u32 {
    INPUT.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        b.resize(len as usize, 0);
        b.as_mut_ptr() as usize as u32
    })
}

#[no_mangle]
pub extern "C" fn output_ptr() -> u32 {
    OUTPUT.with(|b| b.borrow().as_ptr() as usize as u32)
}

/// op 1: decide one GuardIn. Returns the answer's length.
#[no_mangle]
pub extern "C" fn run(op: u32) -> u32 {
    let text = INPUT.with(|b| String::from_utf8(b.borrow().clone()));
    let answer = match (op, text) {
        (1, Ok(t)) => purser_guard_io::decide_json(&t),
        (1, Err(_)) => String::from("{\"ok\":false,\"terms_sha256\":null,\"error\":\"input is not UTF-8\"}"),
        _ => String::from("{\"ok\":false,\"terms_sha256\":null,\"error\":\"unknown operation\"}"),
    };
    OUTPUT.with(|b| {
        let mut b = b.borrow_mut();
        *b = answer.into_bytes();
        b.len() as u32
    })
}
