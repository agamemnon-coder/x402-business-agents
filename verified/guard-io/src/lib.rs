//! The guard core's input and output as JSON (docs/security/verified-core.md). The WebAssembly build
//! (verified/guard-wasm) and the zkVM guest (verified/zk) read exactly this, so the TypeScript differential tests and
//! the proof run the same decision on the same input.
//!
//! Hashes are 64 lowercase hex characters; times are milliseconds since the epoch; the terms are the stored canonical
//! text itself, which the core hashes (its SHA-256 is never taken from the input).
#![no_std]
#![forbid(unsafe_code)]
extern crate alloc;

use alloc::{string::String, vec::Vec};
use purser_guard_core as core_;
use purser_guard_core::{
    ApprovalRow, Clock, CosigRow, Hash, Input, KeyLog, KeyRow, KeyType, Kind, Leg, Limit, LogEntry, Method, NotaryPolicy, NotaryTier,
    PayeeState, PayoutRow, PayoutStatus, Policy, Refusal, Status, StoredSig, WithinRecord,
};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct GuardIn {
    /// The stored canonical terms (proposals.terms_json, as canonicalised).
    pub terms: String,
    /// For a policy change: whether a change loosens the policy (src/policy/loosens.ts).
    #[serde(default)]
    pub loosens: bool,
    pub status: String,
    #[serde(default)]
    pub resuming: bool,
    pub column_sha256: String,
    pub column_expires_at_ms: i64,
    pub approval: Option<ApprovalIn>,
    #[serde(default)]
    pub sigs: Vec<SigIn>,
    #[serde(default)]
    pub keys: Vec<KeyIn>,
    pub log: LogIn,
    #[serde(default)]
    pub cosigs: Vec<CosigIn>,
    pub payee: PayeeIn,
    pub bill: String,
    #[serde(default)]
    pub ledger: Vec<PayoutIn>,
    pub clock: ClockIn,
    pub audit_chain_intact: bool,
    pub checkpoint_ok: bool,
    pub policy: PolicyIn,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ApprovalIn {
    pub approved: bool,
    pub approved_sha256: String,
    /// "passkey", "policy" or "typed"
    pub method: String,
    pub approved_at_ms: i64,
    pub people_named: u8,
    pub keys: Vec<u16>,
    pub within: Option<WithinIn>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct WithinIn {
    pub terms_sha256: String,
    pub limit: Option<LimitIn>,
    pub limit_signed: bool,
    pub mandate_ok: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct LimitIn {
    pub currency: String,
    pub cents: u64,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct SigIn {
    /// "es" (ES256) or "ml" (ML-DSA)
    pub leg: String,
    pub key: u16,
    /// The 32-byte message this stored signature verifies over (checked by the caller).
    pub message: String,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct KeyIn {
    pub id: u16,
    pub person: u16,
    pub sealed: bool,
    pub active: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct LogIn {
    pub on: bool,
    pub consistent: bool,
    #[serde(default)]
    pub entries: Vec<LogEntryIn>,
    #[serde(default)]
    pub cooled: Vec<u16>,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct LogEntryIn {
    /// "enrol" or "revoke"
    pub ev: String,
    pub key: u16,
    /// "classical" or "hybrid" (enrol only)
    #[serde(default)]
    pub ty: Option<String>,
    #[serde(default)]
    pub endorsed: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct CosigIn {
    pub notary: u8,
    pub terms_sha256: String,
    pub valid: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct PayeeIn {
    /// "established", "unknown", "cooling" or "vetoed"
    pub state: String,
    #[serde(default)]
    pub not_before_ms: i64,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct PayoutIn {
    pub bill: String,
    pub request_id: String,
    pub approval_sha256: String,
    pub status: String,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct ClockIn {
    pub now_ms: i64,
    pub floor_ms: Option<i64>,
    pub ceiling_ms: Option<i64>,
    pub fresh: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct PolicyIn {
    pub secure_time_required: bool,
    pub cancel_window_ms: i64,
    pub four_eyes: bool,
    pub pq_leg_required: bool,
    pub notary: Option<NotaryIn>,
    pub small_amount_cents: u64,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct NotaryIn {
    pub currency: String,
    pub tiers: Vec<TierIn>,
    pub stands: bool,
}

#[derive(Deserialize, Serialize, Clone, Debug)]
#[serde(deny_unknown_fields)]
pub struct TierIn {
    pub above_cents: u64,
    pub k: u8,
    /// The notaries of the tier, 0..8.
    pub from: Vec<u8>,
}

/// The verdict, with the SHA-256 the core computed over the terms.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
pub struct GuardOut {
    pub ok: bool,
    /// "begin" or "resume" when ok.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub may_send: Option<bool>,
    /// The refusal's name when not ok (Refusal's variant name).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub refusal: Option<String>,
    /// SHA-256 of `terms` (null when the input itself is malformed).
    pub terms_sha256: Option<String>,
    /// Why the input is not well formed, when it is not (then nothing was decided).
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub error: Option<String>,
}

pub fn hex(h: &Hash) -> String {
    const D: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(64);
    for b in h {
        s.push(D[(b >> 4) as usize] as char);
        s.push(D[(b & 15) as usize] as char);
    }
    s
}

pub fn unhex(s: &str) -> Result<Hash, String> {
    let b = s.as_bytes();
    if b.len() != 64 {
        return Err(alloc::format!("not 64 hex characters: {s}"));
    }
    let mut out = [0u8; 32];
    for i in 0..32 {
        let v = |c: u8| match c {
            b'0'..=b'9' => Ok(c - b'0'),
            b'a'..=b'f' => Ok(c - b'a' + 10),
            _ => Err(alloc::format!("not lowercase hex: {s}")),
        };
        out[i] = v(b[2 * i])? << 4 | v(b[2 * i + 1])?;
    }
    Ok(out)
}

fn ccy(s: &str) -> Result<[u8; 3], String> {
    let b = s.as_bytes();
    if b.len() == 3 { Ok([b[0], b[1], b[2]]) } else { Err(alloc::format!("not a currency code: {s}")) }
}

pub fn status_of(s: &str) -> Result<Status, String> {
    Ok(match s {
        "PENDING_APPROVAL" => Status::PendingApproval,
        "APPROVED" => Status::Approved,
        "REJECTED" => Status::Rejected,
        "EXPIRED" => Status::Expired,
        "SUPERSEDED" => Status::Superseded,
        "EXECUTING" => Status::Executing,
        "EXECUTED" => Status::Executed,
        "FAILED" => Status::Failed,
        "NEEDS_REAPPROVAL" => Status::NeedsReapproval,
        _ => return Err(alloc::format!("unknown status {s}")),
    })
}

fn payout_status(s: &str) -> Result<PayoutStatus, String> {
    Ok(match s {
        "SUBMITTING" => PayoutStatus::Submitting,
        "RECORDED" => PayoutStatus::Recorded,
        "PAID" => PayoutStatus::Paid,
        "CANCELLED" => PayoutStatus::Cancelled,
        "FAILED" => PayoutStatus::Failed,
        "RETURNED" => PayoutStatus::Returned,
        "REFUNDED" => PayoutStatus::Refunded,
        _ => return Err(alloc::format!("unknown payout status {s}")),
    })
}

pub fn refusal_name(r: Refusal) -> &'static str {
    match r {
        Refusal::NotPorted => "NotPorted",
        Refusal::Expired => "Expired",
        Refusal::SecureTime => "SecureTime",
        Refusal::LedgerTampered => "LedgerTampered",
        Refusal::Unanchored => "Unanchored",
        Refusal::CancelWindow => "CancelWindow",
        Refusal::NotRunnable => "NotRunnable",
        Refusal::NoApproval => "NoApproval",
        Refusal::Hash => "Hash",
        Refusal::Key => "Key",
        Refusal::Legs => "Legs",
        Refusal::People => "People",
        Refusal::WithinLimit => "WithinLimit",
        Refusal::TypedPrefix => "TypedPrefix",
        Refusal::Quorum => "Quorum",
        Refusal::Payee => "Payee",
        Refusal::OtherPayout => "OtherPayout",
    }
}

/// The input's owned rows, converted, from which `Input` borrows.
struct Rows {
    appr_keys: Vec<u16>,
    sigs: Vec<StoredSig>,
    keys: Vec<KeyRow>,
    entries: Vec<LogEntry>,
    cooled: Vec<u16>,
    cosigs: Vec<CosigRow>,
    ledger: Vec<PayoutRow>,
    tiers: Vec<NotaryTier>,
}

fn rows(g: &GuardIn) -> Result<Rows, String> {
    let sigs = g.sigs.iter().map(|s| {
        Ok(StoredSig {
            leg: match s.leg.as_str() { "es" => Leg::Es256, "ml" => Leg::MlDsa, x => return Err(alloc::format!("unknown leg {x}")) },
            key: s.key,
            message: unhex(&s.message)?,
        })
    }).collect::<Result<Vec<_>, String>>()?;
    let keys = g.keys.iter().map(|k| KeyRow { id: k.id, person: k.person, sealed: k.sealed, active: k.active }).collect();
    let entries = g.log.entries.iter().map(|e| {
        Ok(match e.ev.as_str() {
            "enrol" => LogEntry::Enrol {
                key: e.key,
                ty: match e.ty.as_deref() { Some("classical") => KeyType::Classical, Some("hybrid") => KeyType::Hybrid, x => return Err(alloc::format!("unknown key type {x:?}")) },
                endorsed: e.endorsed,
            },
            "revoke" => LogEntry::Revoke { key: e.key },
            x => return Err(alloc::format!("unknown log event {x}")),
        })
    }).collect::<Result<Vec<_>, String>>()?;
    let cosigs = g.cosigs.iter().map(|c| Ok(CosigRow { notary: c.notary, terms_sha256: unhex(&c.terms_sha256)?, valid: c.valid })).collect::<Result<Vec<_>, String>>()?;
    let ledger = g.ledger.iter().map(|r| {
        Ok(PayoutRow { bill: unhex(&r.bill)?, request_id: unhex(&r.request_id)?, approval_sha256: unhex(&r.approval_sha256)?, status: payout_status(&r.status)? })
    }).collect::<Result<Vec<_>, String>>()?;
    let tiers = match &g.policy.notary {
        Some(n) => n.tiers.iter().map(|t| {
            let mut from = 0u8;
            for &x in &t.from {
                if x >= 8 { return Err(String::from("a notary is 0..8")); }
                from |= 1 << x;
            }
            Ok(NotaryTier { above_cents: t.above_cents, k: t.k, from })
        }).collect::<Result<Vec<_>, String>>()?,
        None => Vec::new(),
    };
    Ok(Rows { appr_keys: g.approval.as_ref().map(|a| a.keys.clone()).unwrap_or_default(), sigs, keys, entries, cooled: g.log.cooled.clone(), cosigs, ledger, tiers })
}

/// Decides one input. Malformed input decides nothing (`error`).
pub fn decide_in(g: &GuardIn) -> GuardOut {
    let fail = |e: String| GuardOut { ok: false, mode: None, may_send: None, refusal: None, terms_sha256: None, error: Some(e) };
    let r = match rows(g) { Ok(r) => r, Err(e) => return fail(e) };
    let approval = match &g.approval {
        None => None,
        Some(a) => {
            let within = match &a.within {
                None => None,
                Some(w) => Some(WithinRecord {
                    terms_sha256: match unhex(&w.terms_sha256) { Ok(h) => h, Err(e) => return fail(e) },
                    limit: match &w.limit { None => None, Some(l) => Some(Limit { currency: match ccy(&l.currency) { Ok(c) => c, Err(e) => return fail(e) }, cents: l.cents }) },
                    limit_signed: w.limit_signed,
                    mandate_ok: w.mandate_ok,
                }),
            };
            Some(ApprovalRow {
                approved: a.approved,
                approved_sha256: match unhex(&a.approved_sha256) { Ok(h) => h, Err(e) => return fail(e) },
                method: match a.method.as_str() { "passkey" => Method::Passkey, "policy" => Method::Policy, "typed" => Method::TypedPrefix, x => return fail(alloc::format!("unknown method {x}")) },
                approved_at_ms: a.approved_at_ms,
                people_named: a.people_named,
                keys: &r.appr_keys,
                within,
            })
        }
    };
    let notary = match &g.policy.notary {
        None => None,
        Some(n) => Some(NotaryPolicy { currency: match ccy(&n.currency) { Ok(c) => c, Err(e) => return fail(e) }, tiers: &r.tiers, stands: n.stands }),
    };
    let payee = match g.payee.state.as_str() {
        "established" => PayeeState::Established,
        "unknown" => PayeeState::Unknown,
        "cooling" => PayeeState::Cooling { not_before_ms: g.payee.not_before_ms },
        "vetoed" => PayeeState::Vetoed,
        x => return fail(alloc::format!("unknown payee state {x}")),
    };
    let input = Input {
        status: match status_of(&g.status) { Ok(s) => s, Err(e) => return fail(e) },
        resuming: g.resuming,
        column_sha256: match unhex(&g.column_sha256) { Ok(h) => h, Err(e) => return fail(e) },
        column_expires_at_ms: g.column_expires_at_ms,
        approval,
        sigs: &r.sigs,
        keys: &r.keys,
        log: KeyLog { on: g.log.on, consistent: g.log.consistent, entries: &r.entries, cooled: &r.cooled },
        cosigs: &r.cosigs,
        payee,
        bill: match unhex(&g.bill) { Ok(h) => h, Err(e) => return fail(e) },
        ledger: &r.ledger,
        clock: Clock { now_ms: g.clock.now_ms, floor_ms: g.clock.floor_ms, ceiling_ms: g.clock.ceiling_ms, fresh: g.clock.fresh },
        audit_chain_intact: g.audit_chain_intact,
        checkpoint_ok: g.checkpoint_ok,
        policy: Policy {
            secure_time_required: g.policy.secure_time_required,
            cancel_window_ms: g.policy.cancel_window_ms,
            four_eyes: g.policy.four_eyes,
            pq_leg_required: g.policy.pq_leg_required,
            notary,
            small_amount_cents: g.policy.small_amount_cents,
        },
    };
    let sha = core_::sha256(&[g.terms.as_bytes()]);
    let verdict = core_::decide(&input, g.terms.as_bytes(), g.loosens);
    match verdict {
        Ok(go) => GuardOut {
            ok: true,
            mode: Some(String::from(match go.mode { core_::Mode::Begin => "begin", core_::Mode::Resume => "resume" })),
            may_send: Some(go.may_send),
            refusal: None,
            terms_sha256: Some(hex(&sha)),
            error: None,
        },
        Err(r) => GuardOut { ok: false, mode: None, may_send: None, refusal: Some(String::from(refusal_name(r))), terms_sha256: Some(hex(&sha)), error: None },
    }
}

/// The kind the core reads from the terms (for the zk guest's public output).
pub fn kind_name(k: Kind) -> &'static str {
    match k {
        Kind::InvoicePayment => "invoice_payment",
        Kind::SupplierPayment => "supplier_payment",
        Kind::BankFilePayment => "bank_file_payment",
        Kind::McpFirewallCall => "mcp_firewall_call",
        Kind::PolicyChange => "policy_change",
        Kind::NoMoneyOut => "no_money_out",
        Kind::Unsupported => "unsupported",
    }
}

/// Decides a JSON text; the answer as JSON.
pub fn decide_json(text: &str) -> String {
    let out = match serde_json::from_str::<GuardIn>(text) {
        Ok(g) => decide_in(&g),
        Err(e) => GuardOut { ok: false, mode: None, may_send: None, refusal: None, terms_sha256: None, error: Some(alloc::format!("not a guard input: {e}")) },
    };
    serde_json::to_string(&out).unwrap_or_else(|_| String::from("{\"ok\":false,\"terms_sha256\":null,\"error\":\"serialisation\"}"))
}
