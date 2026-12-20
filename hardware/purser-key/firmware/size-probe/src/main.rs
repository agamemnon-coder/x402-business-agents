//! Not firmware: a bare Cortex-M33 binary that links what the Purser Key core does for one approval (check the
//! terms, draw the screen, build both legs' messages, sign with ML-DSA-65 or -87), so that the linker keeps exactly
//! that code and `sections.mjs` can report its flash size. Inputs are read from fixed addresses so nothing is
//! optimised away. It is never flashed or run.
#![no_std]
#![no_main]
#![allow(clippy::missing_safety_doc)]

use purser_key_core::{approval, mldsa, render, webauthn};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}

#[no_mangle]
pub extern "C" fn _start() -> ! {
    // SAFETY: never executed; the addresses only stop the compiler from knowing the inputs.
    let terms = unsafe { core::slice::from_raw_parts(0x2000_0000 as *const u8, 400) };
    let cdj = unsafe { core::slice::from_raw_parts(0x2000_1000 as *const u8, 120) };
    let origins = ["https://purser.example"];
    let policy = approval::Policy { rp_id: "purser.example", origins: &origins };
    let req = approval::Request { rp_id: "purser.example", terms, client_data_json: cdj };
    if let Ok(c) = approval::check(&req, &policy) {
        let mut fb = render::Framebuffer::new(render::EPAPER_213);
        let page = render::Page::Approval(c.view());
        let _ = render::draw(&mut fb, render::EPAPER_213, &page, render::Footer::PressToSign);
        unsafe { core::ptr::write_volatile(0x2000_2000 as *mut u8, fb.row(5)[3]) };
        if let Ok(shown) = c.show(|_| true) {
            let action = approval::UserAction { verified: true, pressed: true, ms_after_shown: 2000 };
            if let Ok(conf) = shown.confirm(action) {
                let legs = (
                    approval::Leg { credential_id: &[1; 32], sign_count: 1, uv_method: "pin" },
                    approval::Leg { credential_id: &[2; 32], sign_count: 1, uv_method: "pin" },
                );
                if let Ok(s) = conf.messages(legs.0, legs.1) {
                    let mut sig = [0u8; mldsa::MAX_SIGNATURE];
                    let alg = unsafe { core::ptr::read_volatile(0x2000_3000 as *const i32) };
                    let alg = if alg == 0 { webauthn::ML_DSA_65 } else { webauthn::ML_DSA_87 };
                    let _ = mldsa::sign(alg, [1; 32], s.pq.message(), [2; 32], &mut sig);
                    unsafe { core::ptr::write_volatile(0x2000_2001 as *mut u8, sig[7]) };
                }
            }
        }
    }
    loop {}
}
