//! Verifies a RISC Zero receipt (bincode, as `purser-zk prove` writes it) against an image id the caller pins, and
//! returns its journal. WebAssembly, no wasm-bindgen: `input(len)` gives a buffer for the JSON request
//! `{"receipt_b64": …, "image_id": "<64 hex>"}`, `run(1)` answers `{ok, journal}` or `{ok: false, reason}` at
//! `output_ptr()`, its length returned. docs/security/zk-engine.md.
use risc0_zkvm::{sha::Digest, Receipt};
use std::cell::RefCell;

thread_local! {
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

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

fn b64(s: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => continue,
            _ => return Err("receipt_b64 is not base64".into()),
        } as u32;
        acc = acc << 6 | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Ok(out)
}

/// Verifies `receipt` against `image_id` (64 hex characters, the guest's image id as bytes); the journal's bytes.
pub fn verify(receipt: &[u8], image_id: &str) -> Result<Vec<u8>, String> {
    let id: Digest = Digest::try_from(
        (0..32).map(|i| u8::from_str_radix(image_id.get(2 * i..2 * i + 2).ok_or("image_id is not 64 hex")?, 16).map_err(|_| "image_id is not hex")).collect::<Result<Vec<u8>, _>>()?.as_slice(),
    )
    .map_err(|_| "image_id is not 32 bytes".to_string())?;
    let r: Receipt = bincode::deserialize(receipt).map_err(|e| format!("not a receipt: {e}"))?;
    r.verify(id).map_err(|e| format!("the receipt does not verify: {e}"))?;
    Ok(r.journal.bytes)
}

#[no_mangle]
pub extern "C" fn run(op: u32) -> u32 {
    let req = INPUT.with(|b| b.borrow().clone());
    let answer = (|| -> Result<serde_json::Value, String> {
        if op != 1 {
            return Err("unknown operation".into());
        }
        let v: serde_json::Value = serde_json::from_slice(&req).map_err(|e| format!("not JSON: {e}"))?;
        let receipt = b64(v["receipt_b64"].as_str().ok_or("receipt_b64 missing")?)?;
        let journal = verify(&receipt, v["image_id"].as_str().ok_or("image_id missing")?)?;
        let j: serde_json::Value = serde_json::from_slice(&journal).map_err(|e| format!("the journal is not JSON: {e}"))?;
        Ok(serde_json::json!({ "ok": true, "journal": j }))
    })()
    .unwrap_or_else(|reason| serde_json::json!({ "ok": false, "reason": reason }));
    OUTPUT.with(|b| {
        let mut b = b.borrow_mut();
        *b = serde_json::to_vec(&answer).unwrap_or_default();
        b.len() as u32
    })
}
