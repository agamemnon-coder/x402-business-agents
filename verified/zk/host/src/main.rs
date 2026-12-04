// purser-zk: proves the zk guard statement for one input and verifies a receipt (docs/security/zk-engine.md).
//
//   purser-zk prove  <input.json> <receipt.bin> [--po2 N] [--succinct]   prints {journal, image_id, sizes, times, peak RAM}
//   purser-zk verify <receipt.bin>                                        prints {ok, journal, image_id} or {ok: false, reason}
//   purser-zk compress <receipt.bin> <succinct.bin>                       recursion: one succinct receipt, same journal
//   purser-zk exec   <input.json>                                         runs the guest without proving: {journal, cycles}
//
// The input is purser-zk-statement's ZkIn as JSON (private: it never leaves this machine); the receipt carries only
// the journal (terms_sha256, policy_commitment, verdict) and the proof. Test money only.
use purser_zk_methods::{PURSER_GUARD_GUEST_ELF, PURSER_GUARD_GUEST_ID};
use purser_zk_statement::Journal;
use risc0_zkvm::{default_executor, default_prover, ExecutorEnv, ProverOpts, Receipt};
use std::time::Instant;

fn peak_kb() -> u64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| s.lines().find(|l| l.starts_with("VmHWM:")).map(|l| l.split_whitespace().nth(1).unwrap_or("0").parse().unwrap_or(0)))
        .unwrap_or(0)
}

fn image_id_hex() -> String {
    PURSER_GUARD_GUEST_ID.iter().flat_map(|w| w.to_le_bytes()).map(|b| format!("{b:02x}")).collect()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("prove") if args.len() >= 4 => {
            let input = std::fs::read(&args[2]).expect("read input");
            let po2: u32 = args.iter().position(|a| a == "--po2").and_then(|i| args.get(i + 1)).map(|s| s.parse().expect("--po2 N")).unwrap_or(18);
            let succinct = args.iter().any(|a| a == "--succinct");
            let env = ExecutorEnv::builder().write(&input).expect("write").segment_limit_po2(po2).build().expect("env");
            let opts = if succinct { ProverOpts::succinct() } else { ProverOpts::default() };
            let t = Instant::now();
            let info = default_prover().prove_with_opts(env, PURSER_GUARD_GUEST_ELF, &opts).expect("prove");
            let prove_ms = t.elapsed().as_millis();
            let receipt = info.receipt;
            let bytes = bincode::serialize(&receipt).expect("serialize");
            std::fs::write(&args[3], &bytes).expect("write receipt");
            let t = Instant::now();
            receipt.verify(PURSER_GUARD_GUEST_ID).expect("verify");
            let verify_ms = t.elapsed().as_millis();
            let journal: Journal = serde_json::from_slice(&receipt.journal.bytes).expect("journal");
            println!("{}", serde_json::json!({
                "journal": journal, "image_id": image_id_hex(), "receipt_bytes": bytes.len(),
                "cycles_user": info.stats.user_cycles, "cycles_total": info.stats.total_cycles, "segments": info.stats.segments,
                "segment_po2": po2, "succinct": succinct, "prove_ms": prove_ms, "verify_ms": verify_ms, "host_peak_rss_kb": peak_kb(),
            }));
        }
        Some("compress") if args.len() >= 4 => {
            let bytes = std::fs::read(&args[2]).expect("read receipt");
            let receipt: Receipt = bincode::deserialize(&bytes).expect("receipt");
            let t = Instant::now();
            let succinct = default_prover().compress(&ProverOpts::succinct(), &receipt).expect("compress");
            let compress_ms = t.elapsed().as_millis();
            let out = bincode::serialize(&succinct).expect("serialize");
            std::fs::write(&args[3], &out).expect("write");
            let t = Instant::now();
            succinct.verify(PURSER_GUARD_GUEST_ID).expect("verify");
            let verify_ms = t.elapsed().as_millis();
            assert_eq!(succinct.journal.bytes, receipt.journal.bytes, "the journal changed");
            println!("{}", serde_json::json!({ "compress_ms": compress_ms, "succinct_receipt_bytes": out.len(), "composite_receipt_bytes": bytes.len(), "verify_ms": verify_ms }));
        }
        Some("exec") if args.len() >= 3 => {
            let input = std::fs::read(&args[2]).expect("read input");
            let env = ExecutorEnv::builder().write(&input).expect("write").build().expect("env");
            let t = Instant::now();
            let info = default_executor().execute(env, PURSER_GUARD_GUEST_ELF).expect("execute");
            let journal: Journal = serde_json::from_slice(&info.journal.bytes).expect("journal");
            let segments: Vec<u32> = info.segments.iter().map(|s| s.po2).collect();
            println!("{}", serde_json::json!({ "journal": journal, "cycles_total": info.cycles(), "segments_po2": segments, "exec_ms": t.elapsed().as_millis(), "image_id": image_id_hex() }));
        }
        Some("verify") if args.len() >= 3 => {
            let bytes = std::fs::read(&args[2]).expect("read receipt");
            let t = Instant::now();
            let out = match bincode::deserialize::<Receipt>(&bytes) {
                Err(e) => serde_json::json!({ "ok": false, "reason": format!("not a receipt: {e}") }),
                Ok(r) => match r.verify(PURSER_GUARD_GUEST_ID) {
                    Err(e) => serde_json::json!({ "ok": false, "reason": format!("{e}") }),
                    Ok(()) => match serde_json::from_slice::<Journal>(&r.journal.bytes) {
                        Ok(j) => serde_json::json!({ "ok": true, "journal": j, "image_id": image_id_hex() }),
                        Err(e) => serde_json::json!({ "ok": false, "reason": format!("journal: {e}") }),
                    },
                },
            };
            let ms = t.elapsed().as_millis();
            let mut out = out;
            out["verify_ms"] = serde_json::json!(ms);
            println!("{out}");
            if out["ok"] != true {
                std::process::exit(1);
            }
        }
        _ => {
            eprintln!("usage: purser-zk prove <input.json> <receipt.bin> [--po2 N] [--succinct] | purser-zk verify <receipt.bin>");
            std::process::exit(2);
        }
    }
}
