// The zk statement, run natively: refusals first (a cent changed, a wrong policy, a revoked key, a malformed input),
// then the passing payment. The proof itself (verified/zk/host) must reproduce exactly these journals.
use purser_guard_core::{approval_challenge, sha256};
use purser_guard_io::hex;
use purser_zk_statement::*;
use serde_json::{json, Value};

const T0: i64 = 1_796_378_400_000; // 2026-12-04T10:00:00Z

fn terms(amount: &str) -> String {
    format!("{{\"amount\":\"{amount}\",\"currency\":\"EUR\",\"expires_at\":\"2026-12-04T11:00:00Z\",\"invoice_no\":\"BTX-1\",\"kind\":\"invoice_payment\",\"proposal_id\":\"P-0001\",\"schema\":\"kit11.approval-terms/v1\",\"transfer_request_id\":\"r-btx-1\",\"vendor\":\"Bergtex Textil GmbH\"}}")
}

/// The CFO signed 1,200.00 EUR with a sealed, active passkey; the policy asks one notary of two above 1,000.00 EUR.
pub fn signed_input() -> Value {
    let t = terms("1200.00");
    let sha = sha256(&[t.as_bytes()]);
    json!({
        "guard": {
            "terms": t, "status": "APPROVED", "column_sha256": hex(&sha), "column_expires_at_ms": T0 + 3_600_000,
            "approval": { "approved": true, "approved_sha256": hex(&sha), "method": "passkey", "approved_at_ms": T0 - 1_800_000, "people_named": 1, "keys": [1], "within": null },
            "sigs": [{ "leg": "es", "key": 1, "message": hex(&approval_challenge(&sha)) }],
            "keys": [{ "id": 1, "person": 1, "sealed": true, "active": true }],
            "log": { "on": true, "consistent": true, "entries": [{ "ev": "enrol", "key": 1, "ty": "classical", "endorsed": true }], "cooled": [] },
            "cosigs": [{ "notary": 0, "terms_sha256": hex(&sha), "valid": true }],
            "payee": { "state": "established" },
            "bill": hex(&sha256(&[b"bill:BTX-1"])), "ledger": [],
            "clock": { "now_ms": T0, "floor_ms": null, "ceiling_ms": null, "fresh": true },
            "audit_chain_intact": true, "checkpoint_ok": true,
            "policy": { "secure_time_required": true, "cancel_window_ms": 600_000, "four_eyes": false, "pq_leg_required": false, "small_amount_cents": 100,
                        "notary": { "currency": "EUR", "stands": true, "tiers": [{ "above_cents": 100_000, "k": 1, "from": [0, 1] }] } }
        },
        "salt": "5a".repeat(32)
    })
}

fn run(v: &Value) -> Journal {
    prove_statement(&serde_json::from_value::<ZkIn>(v.clone()).unwrap())
}

#[test]
fn a_cent_changed_proves_a_refusal_about_other_terms() {
    let mut v = signed_input();
    let signed = run(&v);
    v["guard"]["terms"] = json!(terms("1200.01"));
    let j = run(&v);
    assert!(!j.ok);
    assert_eq!(j.verdict, "Hash");
    assert_ne!(j.terms_sha256, signed.terms_sha256);
    assert_eq!(j.terms_sha256, hex(&sha256(&[terms("1200.01").as_bytes()])));
    assert!(check_journal(&j, &signed.terms_sha256, &signed.policy_commitment).is_err());
}

#[test]
fn a_wrong_policy_changes_the_commitment() {
    let v = signed_input();
    let good = run(&v);
    let mut w = v.clone();
    w["guard"]["policy"]["notary"]["tiers"][0]["above_cents"] = json!(200_000); // a looser quorum: no notary needed
    w["guard"]["cosigs"] = json!([]);
    let j = run(&w);
    assert!(j.ok, "it passes under the looser policy");
    assert_ne!(j.policy_commitment, good.policy_commitment);
    assert_eq!(check_journal(&j, &good.terms_sha256, &good.policy_commitment), Err("the proof was made under another policy".into()));
    // Another approver trusted (a key added to the log), or another salt: another commitment too.
    let mut k = v.clone();
    k["guard"]["log"]["entries"].as_array_mut().unwrap().push(json!({ "ev": "enrol", "key": 9, "ty": "classical", "endorsed": true }));
    assert_ne!(run(&k).policy_commitment, good.policy_commitment);
    let mut s = v.clone();
    s["salt"] = json!("5b".repeat(32));
    assert_ne!(run(&s).policy_commitment, good.policy_commitment);
    // Under the policy as published, the quorum is missing: refused.
    let mut q = v.clone();
    q["guard"]["cosigs"] = json!([]);
    assert_eq!(run(&q).verdict, "Quorum");
}

#[test]
fn a_revoked_key_proves_a_refusal() {
    let mut v = signed_input();
    v["guard"]["log"]["entries"].as_array_mut().unwrap().push(json!({ "ev": "revoke", "key": 1 }));
    let j = run(&v);
    assert_eq!((j.ok, j.verdict.as_str()), (false, "Key"));
    let mut w = signed_input();
    w["guard"]["keys"][0]["active"] = json!(false);
    assert_eq!(run(&w).verdict, "Key");
}

#[test]
fn a_malformed_input_proves_nothing_ok() {
    let mut v = signed_input();
    v["salt"] = json!("not hex");
    let j = run(&v);
    assert_eq!((j.ok, j.verdict.as_str(), j.policy_commitment.as_str()), (false, "malformed", ""));
    let mut w = signed_input();
    w["guard"]["column_sha256"] = json!("00");
    assert_eq!(run(&w).verdict, "malformed");
}

#[test]
fn the_signed_payment_passes_and_its_journal_checks() {
    let v = signed_input();
    let j = run(&v);
    assert_eq!((j.ok, j.verdict.as_str(), j.may_send), (true, "begin", true));
    assert_eq!(j.terms_sha256, hex(&sha256(&[terms("1200.00").as_bytes()])));
    assert_eq!(j.format, FORMAT);
    assert!(check_journal(&j, &j.terms_sha256.clone(), &j.policy_commitment.clone()).is_ok());
    // Deterministic: the same input, the same journal.
    assert_eq!(run(&v), j);
}
