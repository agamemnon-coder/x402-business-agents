// The AIR's refusals first, then its successes. A dishonest prover (witness_unchecked, the honest checks skipped) must
// get no verifying proof: in a debug build Winterfell's prover panics on a trace that breaks a constraint, in a release
// build it emits a proof the verifier refuses; either way `forged` reports that no proof verified.

use alloc::{string::String, vec};
use std::panic;

use crate::prover::{build_trace, prove, prove_witness, witness, witness_unchecked, OsRandom, Witness};
use crate::statement::*;
use crate::verify::{terms_commitment_hex, verify_file, verify_json};

fn record(name: &str) -> PaymentRecord {
    let text = match name {
        "within" => include_str!("../fixtures/record-within.json"),
        "signed" => include_str!("../fixtures/record-signed.json"),
        _ => unreachable!(),
    };
    serde_json::from_str(text).unwrap()
}

/// True when a dishonest witness yields no proof that verifies. In a debug build Winterfell's prover checks the trace
/// against the AIR and panics; in a release build (cargo test --release) it does not, so the proof is made and the
/// verifier alone must refuse it. The prover itself never refuses here: that would test nothing.
fn forged(w: Witness) -> bool {
    let r = panic::catch_unwind(panic::AssertUnwindSafe(|| prove_witness(&w, &mut OsRandom::new().unwrap())));
    match r {
        Err(_) => cfg!(debug_assertions),
        Ok(Err(e)) => panic!("the prover refused by itself: {e}"),
        Ok(Ok(p)) => match verify_file(&p) {
            Ok(_) => false,
            Err(e) => e.0.starts_with("the proof does not verify"),
        },
    }
}

#[test]
fn refuses_a_payee_outside_the_allowlist() {
    let mut rec = record("within");
    rec.policy.payees = vec![String::from("ben_1"), String::from("ben_3")];
    assert!(witness(&rec).err().unwrap().0.starts_with("(c)"));
    let w = witness_unchecked(&rec).unwrap();
    assert!(w.payee_index.is_none());
    assert!(forged(w), "a proof for a payee outside the allowlist verified");
}

#[test]
fn refuses_an_amount_over_the_limit_without_the_tier_bit() {
    let mut rec = record("signed"); // limit EUR 1000.00, amount EUR 1850.00
    rec.approval = String::from("policy");
    assert!(witness(&rec).err().unwrap().0.starts_with("(b)"));
    // within = false with the tier bit 0: (1 − WITHIN)(1 − TIER) = 0 fails.
    assert!(forged(witness_unchecked(&rec).unwrap()));
    // within = true: LIM − AMT is negative, so not 40 bits: the decomposition fails.
    let mut w = witness_unchecked(&rec).unwrap();
    w.within = true;
    assert!(forged(w));
}

#[test]
fn refuses_a_currency_the_policy_does_not_name() {
    let mut rec = record("signed");
    rec.policy.currencies = vec![String::from("USD")];
    assert!(witness(&rec).err().unwrap().0.starts_with("(d)"));
    assert!(forged(witness_unchecked(&rec).unwrap()));
}

#[test]
fn refuses_terms_that_do_not_hash_to_terms_sha256() {
    let mut rec = record("within");
    rec.canonical = rec.canonical.replace("\"amount\":\"1850.00\"", "\"amount\":\"1850.01\"");
    assert!(witness_unchecked(&rec).err().unwrap().0.contains("hash to"));
}

#[test]
fn a_proof_holds_only_for_its_own_public_statement() {
    let p = prove(&record("within")).unwrap();
    assert!(verify_file(&p).is_ok());
    let changed = |f: &dyn Fn(&mut ProofFile)| {
        let mut q = p.clone();
        f(&mut q);
        verify_file(&q).is_err()
    };
    // Terms one cent different: their SHA-256 differs.
    let other = record("within").canonical.replace("\"amount\":\"1850.00\"", "\"amount\":\"1850.01\"");
    assert!(changed(&|q| q.public.terms_sha256 = to_hex(&sha256(other.as_bytes()))));
    // Another policy commitment (the other fixture's).
    let signed = prove(&record("signed")).unwrap();
    assert_ne!(signed.public.policy_commitment, p.public.policy_commitment);
    assert!(changed(&|q| q.public.policy_commitment = signed.public.policy_commitment.clone()));
    // Another tenant.
    assert!(changed(&|q| q.public.tenant = String::from("t_try_other")));
    // Another policy version, terms commitment, tier bit, checkpoint.
    assert!(changed(&|q| q.public.policy_version = 4));
    assert!(changed(&|q| q.public.terms_commitment = signed.public.terms_commitment.clone()));
    assert!(changed(&|q| q.public.cfo_signed = true));
    assert!(changed(&|q| q.public.checkpoint.n = 8));
    // A tampered proof byte, anywhere.
    let bytes = b64u_decode(&p.proof).unwrap();
    for at in [0, bytes.len() / 3, bytes.len() / 2, bytes.len() - 1] {
        let mut b = bytes.clone();
        b[at] ^= 1;
        assert!(changed(&|q| q.proof = b64u_encode(&b)), "a proof with byte {at} changed verified");
    }
    // A byte more, or one less, at the end.
    let mut longer = bytes.clone();
    longer.push(0);
    assert!(changed(&|q| q.proof = b64u_encode(&longer)));
    assert!(changed(&|q| q.proof = b64u_encode(&bytes[..bytes.len() - 1])));
}

#[test]
fn a_proof_for_another_tenant_does_not_verify_as_this_one() {
    let mut rec = record("within");
    rec.tenant = String::from("t_try_other");
    let theirs = prove(&rec).unwrap();
    assert!(verify_file(&theirs).is_ok());
    let mut as_ours = theirs.clone();
    as_ours.public.tenant = record("within").tenant;
    assert!(verify_file(&as_ours).is_err());
}

#[test]
fn proves_a_payment_within_the_limit_and_one_the_cfo_signed() {
    for name in ["within", "signed"] {
        let rec = record(name);
        let p = prove(&rec).unwrap();
        let v = verify_json(&serde_json::to_string(&p).unwrap()).unwrap();
        assert_eq!(v.public.cfo_signed, name == "signed");
        assert!(v.conjectured_bits >= 100, "{} bits", v.conjectured_bits);
        // Whoever holds the terms and the salt recomputes the terms commitment.
        assert_eq!(terms_commitment_hex(&rec.canonical, &rec.terms_sha256, &rec.terms_salt).unwrap(), p.public.terms_commitment);
        assert_eq!(policy_commitment(&rec.tenant, &rec.policy).unwrap(), digest_from_hex(&p.public.policy_commitment).unwrap());
    }
}

#[test]
fn masking_rows_differ_between_two_proofs_of_one_payment() {
    let w = witness(&record("within")).unwrap();
    let (a, b) = (build_trace(&w, &mut OsRandom::new().unwrap()), build_trace(&w, &mut OsRandom::new().unwrap()));
    use winter_prover::Trace;
    assert_eq!(a.main_segment().get(crate::air::AMT, 0), b.main_segment().get(crate::air::AMT, 0));
    assert_ne!(a.main_segment().get(crate::air::AMT, 300), b.main_segment().get(crate::air::AMT, 300));
}

#[test]
fn reads_amounts_as_plain_cents_does() {
    assert_eq!(plain_cents("1850.00"), Some(185000));
    assert_eq!(plain_cents("0.01"), Some(1));
    assert_eq!(plain_cents("000000001.00"), Some(100));
    assert_eq!(plain_cents("999999999.99"), Some(99_999_999_999));
    for bad in ["1850", "1850.0", "1,850.00", "-1.00", "1850.000", "1234567890.00", ".50", "1.5e3", " 1.00", "１.00"] {
        assert_eq!(plain_cents(bad), None, "{bad}");
    }
    assert_eq!(currency_code("EUR"), Some(0x455552));
    assert_eq!(currency_code("eur"), None);
}
