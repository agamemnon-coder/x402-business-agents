//! The statement Purser's zkVM guest proves (docs/security/zk-engine.md), written as a plain no_std library so it runs
//! and is tested natively, and the guest's `main` is three lines around it.
//!
//! Private input (the witness): a `ZkIn`, the guard core's whole input (the stored canonical terms, the approval rows,
//! the stored signatures as facts, the approver keys and their log, the co-signatures, the payee's cooling-off, the
//! payout ledger, the time, the policy) and a 32-byte salt.
//!
//! Public output (the journal): `terms_sha256`, SHA-256 computed INSIDE the guest over the stored canonical terms text,
//! the very hash the CFO's passkey signs (so the proof binds the terms themselves, not a commitment beside them);
//! `policy_commitment`, SHA-256 over the policy the guard applied, the approvers it trusted and the salt; and the
//! verdict of the verified guard core (purser-guard-core, model-checked with Kani) on that input.
#![no_std]
#![forbid(unsafe_code)]
extern crate alloc;

use alloc::string::String;
use purser_guard_core::sha256;
use purser_guard_io::{decide_in, hex, unhex, GuardIn, KeyIn, LogIn, PolicyIn};
use serde::{Deserialize, Serialize};

/// The journal's format tag.
pub const FORMAT: &str = "purser.zk-guard/v1";
/// The policy commitment's domain tag.
pub const POLICY_TAG: &[u8] = b"purser/zk-policy/v1\0";

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ZkIn {
    pub guard: GuardIn,
    /// 64 hex characters: hides the policy behind its commitment.
    pub salt: String,
}

/// What the commitment covers: the policy the guard applies and the approvers it trusts (the passkeys table and the
/// approver-key log). Not the approval rows, signatures, ledger, payee or time: those are the payment's own witness.
#[derive(Serialize)]
struct Committed<'a> {
    format: &'a str,
    policy: &'a PolicyIn,
    keys: &'a [KeyIn],
    log: &'a LogIn,
    salt: &'a str,
}

#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Journal {
    pub format: String,
    pub terms_sha256: String,
    pub policy_commitment: String,
    /// true: execution may begin (or resume).
    pub ok: bool,
    /// "begin" or "resume", or the refusal's name (Refusal), or "malformed".
    pub verdict: String,
    /// When ok: whether a new payout may be sent (false: adopt the one under way only).
    pub may_send: bool,
}

/// SHA-256(POLICY_TAG || the JSON of the committed part); serde_json writes struct fields in declaration order.
pub fn policy_commitment(z: &ZkIn) -> Result<String, String> {
    unhex(&z.salt)?;
    let c = Committed { format: FORMAT, policy: &z.guard.policy, keys: &z.guard.keys, log: &z.guard.log, salt: &z.salt };
    let json = serde_json::to_vec(&c).map_err(|e| alloc::format!("{e}"))?;
    Ok(hex(&sha256(&[POLICY_TAG, &json])))
}

/// The guest's whole computation.
pub fn prove_statement(z: &ZkIn) -> Journal {
    let terms_sha256 = hex(&sha256(&[z.guard.terms.as_bytes()]));
    let policy_commitment = match policy_commitment(z) {
        Ok(c) => c,
        Err(_) => {
            return Journal { format: String::from(FORMAT), terms_sha256, policy_commitment: String::new(), ok: false, verdict: String::from("malformed"), may_send: false };
        }
    };
    let out = decide_in(&z.guard);
    let verdict = match (&out.mode, &out.refusal, &out.error) {
        (Some(m), _, _) if out.ok => m.clone(),
        (_, Some(r), _) => r.clone(),
        _ => String::from("malformed"),
    };
    Journal { format: String::from(FORMAT), terms_sha256, policy_commitment, ok: out.ok, verdict, may_send: out.may_send.unwrap_or(false) }
}

/// What a verifier checks of a journal it holds a verified proof of, against what it expects: the terms it was shown
/// (their SHA-256), the policy the company published (its commitment), and an ok verdict.
pub fn check_journal(j: &Journal, terms_sha256: &str, policy_commitment: &str) -> Result<(), String> {
    if j.format != FORMAT {
        return Err(alloc::format!("not a {FORMAT} journal"));
    }
    if j.terms_sha256 != terms_sha256 {
        return Err(alloc::format!("the proof is about terms {}, not {terms_sha256}", j.terms_sha256));
    }
    if j.policy_commitment != policy_commitment {
        return Err(String::from("the proof was made under another policy"));
    }
    if !j.ok {
        return Err(alloc::format!("the guard refused: {}", j.verdict));
    }
    Ok(())
}
