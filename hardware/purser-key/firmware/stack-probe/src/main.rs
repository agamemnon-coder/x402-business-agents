//! Not firmware: runs the Purser Key core's jobs on an emulated Cortex-M33 (QEMU `mps2-an505`, the Arm SSE-200
//! subsystem) and prints the peak stack each takes, measured by painting: the free stack below the caller is filled
//! with a pattern, the job runs, and the deepest word no longer holding the pattern is its peak. Built exactly as the
//! firmware is (opt-level s, LTO, `thumbv8m.main-none-eabihf`). Output: one JSON line on the semihosting console.
//!
//! ```sh
//! cargo run --release      # needs qemu-system-arm (QEMU 8.2 here)
//! cargo run --release --config 'profile.release.package.libcrux-ml-dsa.opt-level=3'   # as the Solo 2 build
//! ```
//!
//! What QEMU cannot give: time and power (it is not cycle-accurate), and the stack of a real board's interrupt
//! handlers, which comes on top. The seeds and the message are test values, never a device key. Test money only.
#![no_std]
#![no_main]

use core::fmt::Write as _;

use cortex_m_rt::entry;
use cortex_m_semihosting::{debug, hio};
use purser_key_core::{approval, mldsa, render, webauthn};

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    debug::exit(debug::EXIT_FAILURE);
    loop {}
}

extern "C" {
    static __sheap: u32;
}

const PAINT: u32 = 0xC5C5_C5C5;

/// Runs `job` with the stack below this frame painted; returns the bytes of stack it reached below the paint's top.
#[inline(never)]
fn peak_stack(job: fn() -> u32) -> (u32, usize) {
    // SAFETY: __sheap (cortex-m-rt) is the first byte after .bss: everything from it up to the current stack pointer
    // is free stack. The paint stops 256 bytes below the stack pointer, clear of this frame.
    let bottom = (core::ptr::addr_of!(__sheap) as usize + 64) & !3;
    let top = (cortex_m::register::msp::read() as usize - 256) & !3;
    let mut p = bottom;
    while p < top {
        unsafe { core::ptr::write_volatile(p as *mut u32, PAINT) };
        p += 4;
    }
    let r = job();
    let mut p = bottom;
    while p < top && unsafe { core::ptr::read_volatile(p as *const u32) } == PAINT {
        p += 4;
    }
    assert!(p > bottom, "the job reached the bottom of the free stack: give QEMU more RAM");
    (r, top - p)
}

const SEED: [u8; 32] = [0x42; 32];
const RND: [u8; 32] = [0x17; 32];
const MESSAGE: [u8; 84] = [0x5a; 84];

static mut SCRATCH: mldsa::Scratch = mldsa::Scratch::new();
static mut OUT: [u8; mldsa::MAX_SIGNATURE] = [0; mldsa::MAX_SIGNATURE];

fn bb<T>(x: T) -> T {
    core::hint::black_box(x)
}

#[inline(never)]
fn sign(alg: i32) -> u32 {
    let mut sig = [0u8; mldsa::MAX_SIGNATURE];
    let n = mldsa::sign(bb(alg), bb(SEED), bb(&MESSAGE), bb(RND), &mut sig).unwrap_or(0);
    n as u32 + u32::from(bb(&sig)[7])
}

#[inline(never)]
fn sign_with(alg: i32) -> u32 {
    // SAFETY: single-threaded, no interrupts use these.
    let (scratch, out) = unsafe { (&mut *core::ptr::addr_of_mut!(SCRATCH), &mut *core::ptr::addr_of_mut!(OUT)) };
    let n = mldsa::sign_with(bb(alg), bb(SEED), bb(&MESSAGE), bb(RND), scratch, out).unwrap_or(0);
    n as u32
}

#[inline(never)]
fn verify_with(alg: i32) -> u32 {
    let (scratch, out) = unsafe { (&*core::ptr::addr_of!(SCRATCH), &*core::ptr::addr_of!(OUT)) };
    let n = webauthn::ml_dsa_signature_len(alg).unwrap_or(0);
    mldsa::verify(bb(alg), scratch.public_key(), bb(&MESSAGE), &out[..n]).is_ok() as u32
}

#[inline(never)]
fn keygen(alg: i32) -> u32 {
    let mut pk = [0u8; mldsa::MAX_PUBLIC_KEY];
    mldsa::public_key(bb(alg), bb(SEED), &mut pk).unwrap_or(0) as u32
}

const TERMS: &[u8] = br#"{"amount":"1850.00","currency":"EUR","expires_at":"2026-12-04T18:00:00Z","iban":"DE89370400440532013000","invoice_no":"DS-2026-0042","kind":"invoice_payment","payee":"Demo Supplier GmbH","payee_check":{"checked_at":"2026-12-04T09:00:00Z","provider_ref":"vop-test-0042","result":"match"},"proposal_id":"P-0042","schema":"kit11.approval-terms/v2"}"#;
const CDJ: &[u8] = br#"{"type":"webauthn.get","challenge":"TGJd3eDDcEF15qrXeBtiCQ0d53aqetty3lIXoChu1dw","origin":"https://purser.example","crossOrigin":false}"#;

#[inline(never)]
fn check_render() -> u32 {
    let origins = ["https://purser.example"];
    let policy = approval::Policy { rp_id: "purser.example", origins: &origins };
    let req = approval::Request { rp_id: "purser.example", terms: bb(TERMS), client_data_json: bb(CDJ) };
    let Ok(c) = approval::check(&req, &policy) else { return 0 };
    let mut fb = render::Framebuffer::new(render::TFT_240X135);
    let page = render::Page::Approval(c.view());
    if render::draw(&mut fb, render::TFT_240X135, &page, render::Footer::PressToSign).is_err() {
        return 0;
    }
    1 + fb.row(20).iter().map(|&b| b.count_ones()).sum::<u32>()
}

#[entry]
fn main() -> ! {
    let jobs: [(&str, fn() -> u32); 9] = [
        ("check-render-tft", check_render),
        ("mldsa65-keygen", || keygen(webauthn::ML_DSA_65)),
        ("mldsa65-sign", || sign(webauthn::ML_DSA_65)),
        ("mldsa65-sign-with", || sign_with(webauthn::ML_DSA_65)),
        ("mldsa65-verify", || verify_with(webauthn::ML_DSA_65)),
        ("mldsa87-keygen", || keygen(webauthn::ML_DSA_87)),
        ("mldsa87-sign", || sign(webauthn::ML_DSA_87)),
        ("mldsa87-sign-with", || sign_with(webauthn::ML_DSA_87)),
        ("mldsa87-verify", || verify_with(webauthn::ML_DSA_87)),
    ];
    let mut out = hio::hstdout().unwrap();
    let _ = write!(out, "{{\"target\":\"thumbv8m.main-none-eabihf\",\"machine\":\"qemu mps2-an505\",\"jobs\":[");
    for (i, (name, job)) in jobs.iter().enumerate() {
        let (r, bytes) = peak_stack(*job);
        let _ = write!(
            out,
            "{}{{\"job\":\"{name}\",\"peak_stack_bytes\":{bytes},\"result\":{r}}}",
            if i > 0 { "," } else { "" }
        );
    }
    let _ = writeln!(out, "]}}");
    debug::exit(debug::EXIT_SUCCESS);
    loop {}
}
