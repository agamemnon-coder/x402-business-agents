// npm run stark:prove -- <payment record> [-o proof.json]   (and: purser-stark verify <proof.json>)
// The command line around the prover and the Rust verifier: reads a purser.stark-record/v1 file, refuses a false
// statement, writes a purser.stark-proof/v1 file, and prints the measured prove time, size and verify time.

use std::time::Instant;

use purser_stark::{prover, statement::PaymentRecord, verify};

fn fail(msg: &str) -> ! {
    eprintln!("{msg}");
    std::process::exit(1)
}

fn peak_rss_kib() -> Option<u64> {
    let s = std::fs::read_to_string("/proc/self/status").ok()?;
    s.lines().find(|l| l.starts_with("VmHWM:"))?.split_whitespace().nth(1)?.parse().ok()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let usage = "usage: purser-stark prove <record.json> [-o proof.json] | purser-stark verify <proof.json>";
    match args.first().map(String::as_str) {
        Some("prove") => {
            let file = args.get(1).unwrap_or_else(|| fail(usage));
            let out = args.iter().position(|a| a == "-o").and_then(|i| args.get(i + 1)).cloned();
            let text = std::fs::read_to_string(file).unwrap_or_else(|e| fail(&format!("cannot read {file}: {e}")));
            let rec: PaymentRecord = serde_json::from_str(&text).unwrap_or_else(|e| fail(&format!("{file} is not a payment record: {e}")));
            let t = Instant::now();
            let p = prover::prove(&rec).unwrap_or_else(|e| fail(&format!("NO PROOF: {e}")));
            let prove_ms = t.elapsed().as_secs_f64() * 1000.0;
            let json = serde_json::to_string_pretty(&p).expect("a proof file serialises");
            let t = Instant::now();
            let v = verify::verify_file(&p).unwrap_or_else(|e| fail(&format!("the new proof does not verify: {e}")));
            let verify_ms = t.elapsed().as_secs_f64() * 1000.0;
            match &out {
                Some(o) => std::fs::write(o, format!("{json}\n")).unwrap_or_else(|e| fail(&format!("cannot write {o}: {e}"))),
                None => println!("{json}"),
            }
            eprintln!(
                "proved {} in {:.0} ms; proof {} bytes; verified in {:.1} ms; conjectured {} bits, proven {} bits (list decoding) / {} (unique decoding); peak RSS {} MiB",
                p.public.terms_sha256,
                prove_ms,
                v.proof_bytes,
                verify_ms,
                v.conjectured_bits,
                v.proven_bits,
                v.proven_udr_bits,
                peak_rss_kib().map(|k| k / 1024).map_or(String::from("?"), |m| m.to_string())
            );
        }
        Some("verify") => {
            let file = args.get(1).unwrap_or_else(|| fail(usage));
            let text = std::fs::read_to_string(file).unwrap_or_else(|e| fail(&format!("cannot read {file}: {e}")));
            let t = Instant::now();
            match verify::verify_json(&text) {
                Ok(v) => println!("VALID ({:.1} ms, {} bytes, conjectured {} bits): {}", t.elapsed().as_secs_f64() * 1000.0, v.proof_bytes, v.conjectured_bits, v.public.terms_sha256),
                Err(e) => fail(&format!("NOT VALID: {e}")),
            }
        }
        // The refusal fixtures: a proof made from a trace that breaks the statement (built in release, where Winterfell
        // does not check the trace itself), which every verifier must refuse.
        #[cfg(feature = "forge")]
        Some("forge") => {
            let (what, file, out) = match (args.get(1), args.get(2), args.get(3)) {
                (Some(w), Some(f), Some(o)) => (w.as_str(), f, o),
                _ => fail("usage: purser-stark forge payee|limit <record.json> <out.json>"),
            };
            let text = std::fs::read_to_string(file).unwrap_or_else(|e| fail(&format!("cannot read {file}: {e}")));
            let mut rec: PaymentRecord = serde_json::from_str(&text).unwrap_or_else(|e| fail(&format!("not a record: {e}")));
            let mut w = match what {
                // The payee taken out of the allowlist; the path of leaf 0 is used instead.
                "payee" => {
                    rec.policy.payees.retain(|p| p != "ben_2");
                    prover::witness_unchecked(&rec).unwrap_or_else(|e| fail(&e.0))
                }
                // Approved by code (no tier bit) above the limit, claiming to be within it.
                "limit" => {
                    rec.approval = String::from("policy");
                    rec.policy.limit = Some(purser_stark::statement::Limit { currency: String::from("EUR"), amount: String::from("1000.00") });
                    prover::witness_unchecked(&rec).unwrap_or_else(|e| fail(&e.0))
                }
                _ => fail("forge payee|limit"),
            };
            if what == "limit" {
                w.within = true;
            }
            let p = prover::prove_witness(&w, &mut prover::OsRandom::new().unwrap()).unwrap_or_else(|e| fail(&e.0));
            match verify::verify_file(&p) {
                Ok(_) => fail("the forged proof VERIFIED: the AIR does not refuse it"),
                Err(e) => eprintln!("forged {what}: refused as expected ({e})"),
            }
            std::fs::write(out, format!("{}\n", serde_json::to_string_pretty(&p).unwrap())).unwrap();
        }
        _ => fail(usage),
    }
}
