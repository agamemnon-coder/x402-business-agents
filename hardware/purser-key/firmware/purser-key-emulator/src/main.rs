//! `purser-key-emulator`: the Purser Key firmware as a local authenticator.
//!
//! ```text
//! purser-key-emulator serve --rp-id ID --origin URL [--origin URL ...] [--state DIR] [--screens DIR]
//!                           [--geometry epaper|tft] [--timeout-ms N] [--simulated-clock]
//! purser-key-emulator render --terms FILE --out FILE.png [--geometry epaper|tft] [--scale N]
//! purser-key-emulator ram-report                     (peak stack and heap of the core's ML-DSA signing)
//! ```
//!
//! `serve` speaks frames on stdin/stdout: one byte of channel, four bytes of big-endian length, the payload.
//!
//! | Channel | In (to the device) | Out (from the device) |
//! |---|---|---|
//! | 1, USB | A CTAP request: command byte, CBOR | The answer: status byte, CBOR |
//! | 2, the person | `press`, `press <ms>` (with `--simulated-clock`: the press comes `ms` after the refresh), `cancel` | `screen <kind> <footer>[ <reason>]` at each refresh |
//! | 3, the panel | - | The PNG of the refresh, after its channel-2 line |
//!
//! The two inputs stay apart in the firmware: CTAP requests reach only the authenticator, presses only the panel.
//! On the device the button is a secure-world GPIO; here, whoever holds stdin plays the finger (it is an emulator).

use std::io::{Read, Write};
use std::process::ExitCode;
use std::sync::mpsc;
use std::sync::Mutex;

use purser_key_core::approval::{self, Policy, Request};
use purser_key_core::render::{self, Footer, Framebuffer, Geometry, Page, EPAPER_213, TFT_240X135};
use purser_key_emulator::{png, EmuConfig, Finger};

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn args_all(args: &[String], name: &str) -> Vec<String> {
    args.windows(2).filter(|w| w[0] == name).map(|w| w[1].clone()).collect()
}

fn geometry(args: &[String]) -> Geometry {
    match arg(args, "--geometry").as_deref() {
        Some("tft") => TFT_240X135,
        _ => EPAPER_213,
    }
}

fn footer_name(f: Footer) -> String {
    match f {
        Footer::PressToSign => "press-to-sign".into(),
        Footer::PressToConfirm => "press-to-confirm".into(),
        Footer::Signed(n) => format!("signed:{n}"),
        Footer::Refused => "refused".into(),
        Footer::Cancelled => "cancelled".into(),
        Footer::Idle => "idle".into(),
    }
}

fn frame(out: &mut impl Write, ch: u8, payload: &[u8]) -> std::io::Result<()> {
    out.write_all(&[ch])?;
    out.write_all(&(payload.len() as u32).to_be_bytes())?;
    out.write_all(payload)?;
    out.flush()
}

fn serve(args: &[String]) -> ExitCode {
    let Some(rp_id) = arg(args, "--rp-id") else {
        eprintln!("serve needs --rp-id");
        return ExitCode::from(2);
    };
    let origins = args_all(args, "--origin");
    if origins.is_empty() {
        eprintln!("serve needs at least one --origin");
        return ExitCode::from(2);
    }
    let simulated = args.iter().any(|a| a == "--simulated-clock");
    let screens = arg(args, "--screens").map(std::path::PathBuf::from);
    if let Some(d) = &screens {
        let _ = std::fs::create_dir_all(d);
    }
    let cfg = EmuConfig {
        rp_id,
        origins,
        press_timeout_ms: arg(args, "--timeout-ms").and_then(|t| t.parse().ok()).unwrap_or(60_000),
    };
    let (req_tx, req_rx) = mpsc::channel::<Vec<u8>>();
    let (finger_tx, finger_rx) = mpsc::channel::<Finger>();
    std::thread::spawn(move || {
        let mut stdin = std::io::stdin().lock();
        loop {
            let mut head = [0u8; 5];
            if stdin.read_exact(&mut head).is_err() {
                return;
            }
            let len = u32::from_be_bytes([head[1], head[2], head[3], head[4]]) as usize;
            if len > 64 * 1024 {
                return;
            }
            let mut payload = vec![0u8; len];
            if stdin.read_exact(&mut payload).is_err() {
                return;
            }
            match head[0] {
                1 => {
                    if req_tx.send(payload).is_err() {
                        return;
                    }
                }
                2 => {
                    let text = String::from_utf8_lossy(&payload).into_owned();
                    let mut words = text.split_whitespace();
                    let f = match (words.next(), words.next()) {
                        (Some("press"), Some(ms)) if simulated => {
                            ms.parse().ok().map(|ms| Finger::Press { after_ms: Some(ms) })
                        }
                        (Some("press"), _) => Some(Finger::Press { after_ms: None }),
                        (Some("cancel"), _) => Some(Finger::Cancel),
                        _ => None,
                    };
                    if let Some(f) = f {
                        let _ = finger_tx.send(f);
                    }
                }
                _ => {}
            }
        }
    });
    let out = Mutex::new(std::io::stdout());
    let mut n = 0u32;
    let sink = |r: &purser_key_emulator::Refresh<'_>| {
        let png = png::encode(r.frame, 1);
        let mut line = format!("screen {} {}", r.kind, footer_name(r.footer));
        if let Some(reason) = r.reason {
            line.push(' ');
            line.push_str(reason);
        }
        if let Some(d) = &screens {
            n += 1;
            let _ = std::fs::write(d.join(format!("{n:04}-{}.png", r.kind)), &png);
            let _ = std::fs::write(d.join("latest.png"), &png);
        }
        let mut o = out.lock().expect("stdout");
        let _ = frame(&mut *o, 2, line.as_bytes());
        let _ = frame(&mut *o, 3, &png);
    };
    purser_key_emulator::run(
        &cfg,
        geometry(args),
        arg(args, "--state").map(Into::into),
        finger_rx,
        sink,
        req_rx,
        |a| {
            let mut o = out.lock().expect("stdout");
            let _ = frame(&mut *o, 1, a);
        },
    );
    ExitCode::SUCCESS
}

/// Draws the approval screen of canonical terms (with the challenge computed from them), as the device would.
fn render_terms(args: &[String]) -> ExitCode {
    let (Some(terms_path), Some(out)) = (arg(args, "--terms"), arg(args, "--out")) else {
        eprintln!("render needs --terms FILE --out FILE.png");
        return ExitCode::from(2);
    };
    let terms = match std::fs::read(&terms_path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("{terms_path}: {e}");
            return ExitCode::from(2);
        }
    };
    let terms = terms.strip_suffix(b"\n").unwrap_or(&terms).to_vec();
    let g = geometry(args);
    let scale = arg(args, "--scale").and_then(|s| s.parse().ok()).unwrap_or(1);
    match purser_key_emulator::approval_png(&terms, g, scale) {
        Ok(png) => {
            std::fs::write(&out, png).expect("write the PNG");
            ExitCode::SUCCESS
        }
        Err(reason) => {
            eprintln!("refused: {reason}");
            ExitCode::from(1)
        }
    }
}

mod ram {
    //! Peak RAM of the core's signing: heap by a counting allocator, stack by running the signature in threads of
    //! decreasing stack size (each in a child process, since overflowing a stack aborts the process).
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    pub struct Counting;
    pub static ON: AtomicBool = AtomicBool::new(false);
    pub static CUR: AtomicUsize = AtomicUsize::new(0);
    pub static PEAK: AtomicUsize = AtomicUsize::new(0);

    // SAFETY: forwards every call to the system allocator unchanged; only counts sizes.
    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, l: Layout) -> *mut u8 {
            if ON.load(Ordering::Relaxed) {
                let c = CUR.fetch_add(l.size(), Ordering::Relaxed) + l.size();
                PEAK.fetch_max(c, Ordering::Relaxed);
            }
            // SAFETY: the caller's contract is the system allocator's.
            unsafe { System.alloc(l) }
        }
        unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
            if ON.load(Ordering::Relaxed) {
                CUR.fetch_sub(l.size(), Ordering::Relaxed);
            }
            // SAFETY: as above.
            unsafe { System.dealloc(p, l) }
        }
    }
}

#[global_allocator]
static ALLOC: ram::Counting = ram::Counting;

/// Runs one measured job in a thread with `stack` bytes; returns the heap peak.
fn measured(what: &str, stack: usize) -> usize {
    use std::sync::atomic::Ordering;
    let what = what.to_string();
    std::thread::Builder::new()
        .stack_size(stack)
        .spawn(move || {
            ram::PEAK.store(0, Ordering::Relaxed);
            ram::CUR.store(0, Ordering::Relaxed);
            ram::ON.store(true, Ordering::Relaxed);
            let ok = job(&what);
            ram::ON.store(false, Ordering::Relaxed);
            assert!(ok, "the job failed");
            ram::PEAK.load(Ordering::Relaxed)
        })
        .expect("spawn")
        .join()
        .expect("the job")
}

fn job(what: &str) -> bool {
    use purser_key_core::{mldsa, webauthn};
    let message = [0x5au8; 84];
    match what {
        "mldsa65-sign" | "mldsa87-sign" => {
            let alg = if what.starts_with("mldsa65") { webauthn::ML_DSA_65 } else { webauthn::ML_DSA_87 };
            let mut sig = [0u8; mldsa::MAX_SIGNATURE];
            mldsa::sign(alg, [7; 32], &message, [9; 32], &mut sig).is_ok()
        }
        "check-render" => {
            const TERMS: &[u8] = br#"{"amount":"1850.00","currency":"EUR","expires_at":"2026-12-04T18:00:00Z","iban":"DE89370400440532013000","invoice_no":"DS-2026-0042","kind":"invoice_payment","payee":"Demo Supplier GmbH","payee_check":{"checked_at":"2026-12-04T09:00:00Z","provider_ref":"vop-test-0042","result":"match"},"proposal_id":"P-0042","schema":"kit11.approval-terms/v2"}"#;
            screen_png_core(TERMS)
        }
        _ => false,
    }
}

/// The core's check and render (no PNG encoding, which is the emulator's).
fn screen_png_core(terms: &[u8]) -> bool {
    let challenge = approval::approval_challenge(&approval::terms_sha256(terms));
    let mut c = [0u8; 43];
    approval::b64url_32(&challenge, &mut c);
    let mut cdj = [0u8; 160];
    let head = br#"{"type":"webauthn.get","challenge":""#;
    let tail = br#"","origin":"https://purser.example","crossOrigin":false}"#;
    let n = head.len() + 43 + tail.len();
    cdj[..head.len()].copy_from_slice(head);
    cdj[head.len()..head.len() + 43].copy_from_slice(&c);
    cdj[head.len() + 43..n].copy_from_slice(tail);
    let policy = Policy { rp_id: "purser.example", origins: &["https://purser.example"] };
    let Ok(checked) =
        approval::check(&Request { rp_id: "purser.example", terms, client_data_json: &cdj[..n] }, &policy)
    else {
        return false;
    };
    let mut fb = Framebuffer::new(EPAPER_213);
    render::draw(&mut fb, EPAPER_213, &Page::Approval(checked.view()), Footer::PressToSign).is_ok()
}

fn ram_report() -> ExitCode {
    let exe = std::env::current_exe().expect("own path");
    let mut lines = Vec::new();
    for what in ["mldsa65-sign", "mldsa87-sign", "check-render"] {
        // The smallest stack (4 KiB steps) a child process completes the job in.
        let ok = |stack: usize| {
            std::process::Command::new(&exe)
                .args(["measure", what, &stack.to_string()])
                .stderr(std::process::Stdio::null())
                .stdout(std::process::Stdio::piped())
                .output()
                .map(|o| o.status.success())
                .unwrap_or(false)
        };
        let (mut lo, mut hi) = (4096usize, 4 * 1024 * 1024usize);
        if !ok(hi) {
            eprintln!("{what}: did not complete with {hi} bytes of stack");
            return ExitCode::FAILURE;
        }
        while hi - lo > 4096 {
            let mid = (lo + hi) / 2 / 4096 * 4096;
            if ok(mid) {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        let heap = measured(what, hi + 64 * 1024);
        lines.push(format!("{{\"job\":\"{what}\",\"min_thread_stack_bytes\":{hi},\"heap_peak_bytes\":{heap}}}"));
    }
    println!("[\n  {}\n]", lines.join(",\n  "));
    ExitCode::SUCCESS
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("serve") => serve(&args),
        Some("render") => render_terms(&args),
        Some("ram-report") => ram_report(),
        Some("measure") => {
            let (Some(what), Some(stack)) = (args.get(2), args.get(3).and_then(|s| s.parse().ok())) else {
                return ExitCode::from(2);
            };
            println!("{}", measured(what, stack));
            ExitCode::SUCCESS
        }
        _ => {
            eprintln!("usage: purser-key-emulator serve|render|ram-report (see the source's header)");
            ExitCode::from(2)
        }
    }
}
