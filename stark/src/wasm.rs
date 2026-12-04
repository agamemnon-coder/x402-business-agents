// The WebAssembly face of the verifier (src/proof/stark.ts loads it in Node and in a Worker). No wasm-bindgen and no
// unsafe code: the host asks for an input buffer (input), writes UTF-8 JSON into it, calls run(op), and reads the JSON
// answer from output_ptr()/output_len(). One call at a time (WebAssembly here is single-threaded).
//   op 1  verify       a purser.stark-proof/v1 file      -> {ok, public, conjectured_bits, proven_bits, proven_udr_bits, proof_bytes} | {ok: false, reason}
//   op 2  terms        {canonical, terms_sha256, salt}    -> {ok, commitment} | {ok: false, reason}
//   op 3  policy       {tenant, policy}                   -> {ok, commitment} | {ok: false, reason}

use alloc::{string::String, vec::Vec};
use core::cell::RefCell;
use serde::Deserialize;
use serde_json::json;

use crate::statement::{digest_hex, policy_commitment, PolicyOpening};
use crate::verify::{terms_commitment_hex, verify_json};

std::thread_local! {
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

#[no_mangle]
pub extern "C" fn output_len() -> u32 {
    OUTPUT.with(|b| b.borrow().len() as u32)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TermsIn {
    canonical: String,
    terms_sha256: String,
    salt: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PolicyIn {
    tenant: String,
    policy: PolicyOpening,
}

fn answer(text: &str, op: u32) -> serde_json::Value {
    let no = |reason: String| json!({ "ok": false, "reason": reason });
    match op {
        1 => match verify_json(text) {
            Ok(v) => json!({ "ok": true, "public": v.public, "conjectured_bits": v.conjectured_bits, "proven_bits": v.proven_bits, "proven_udr_bits": v.proven_udr_bits, "proof_bytes": v.proof_bytes }),
            Err(e) => no(e.0),
        },
        2 => match serde_json::from_str::<TermsIn>(text) {
            Ok(t) => match terms_commitment_hex(&t.canonical, &t.terms_sha256, &t.salt) {
                Ok(c) => json!({ "ok": true, "commitment": c }),
                Err(e) => no(e.0),
            },
            Err(e) => no(alloc::format!("not {{canonical, terms_sha256, salt}}: {e}")),
        },
        3 => match serde_json::from_str::<PolicyIn>(text) {
            Ok(p) => match policy_commitment(&p.tenant, &p.policy) {
                Ok(d) => json!({ "ok": true, "commitment": digest_hex(&d) }),
                Err(e) => no(e.0),
            },
            Err(e) => no(alloc::format!("not {{tenant, policy}}: {e}")),
        },
        _ => no(String::from("unknown operation")),
    }
}

/// Runs operation `op` on the input buffer; returns the answer's length (read it at output_ptr()).
#[no_mangle]
pub extern "C" fn run(op: u32) -> u32 {
    let out = INPUT.with(|b| match core::str::from_utf8(&b.borrow()) {
        Ok(text) => answer(text, op),
        Err(_) => json!({ "ok": false, "reason": "the input is not UTF-8" }),
    });
    let bytes = serde_json::to_vec(&out).unwrap_or_else(|_| Vec::from(&b"{\"ok\":false,\"reason\":\"no answer\"}"[..]));
    OUTPUT.with(|b| {
        let mut b = b.borrow_mut();
        *b = bytes;
        b.len() as u32
    })
}
