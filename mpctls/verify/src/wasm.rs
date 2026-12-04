// The WebAssembly face (src/proof/mpcTls.ts loads it), the raw ABI of stark/src/wasm.rs: no wasm-bindgen. The host
// asks for an input buffer (input), writes [root DER length, u32 little-endian][root DER][presentation] into it, calls
// verify(), and reads the JSON answer from output_ptr()/output_len(). One call at a time.

use core::cell::RefCell;

std::thread_local! {
    static INPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

#[unsafe(no_mangle)]
pub extern "C" fn input(len: u32) -> u32 {
    INPUT.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        b.resize(len as usize, 0);
        b.as_mut_ptr() as usize as u32
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn output_ptr() -> u32 {
    OUTPUT.with(|b| b.borrow().as_ptr() as usize as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn output_len() -> u32 {
    OUTPUT.with(|b| b.borrow().len() as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn verify() -> u32 {
    let answer = INPUT.with(|b| {
        let b = b.borrow();
        if b.len() < 4 {
            return String::from(r#"{"ok":false,"reason":"input too short"}"#);
        }
        let n = u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
        if b.len() < 4 + n {
            return String::from(r#"{"ok":false,"reason":"root certificate length past the input"}"#);
        }
        crate::verify_json(&b[4 + n..], &b[4..4 + n])
    });
    OUTPUT.with(|o| {
        let mut o = o.borrow_mut();
        o.clear();
        o.extend_from_slice(answer.as_bytes());
    });
    answer.len() as u32
}

/// No randomness in WebAssembly: verifying needs none, so any call for it fails rather than returns something weak.
fn no_randomness(_: &mut [u8]) -> Result<(), getrandom02::Error> {
    Err(getrandom02::Error::UNSUPPORTED)
}
getrandom02::register_custom_getrandom!(no_randomness);
