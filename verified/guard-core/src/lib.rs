//! The execution guard's decision, as a pure function (docs/security/verified-core.md).
//!
//! `decide` answers: given the stored approval rows, the stored terms and their hash column, the policy and the time,
//! may execution begin (or resume), and if not, which refusal applies. It is a port of the decision `beginExecution`
//! (src/policy/approvals.ts) makes, with the checks of `hashFirst` (src/policy/hashFirst.ts) and
//! `approvalSignatureRefusal` (src/policy/signedApproval.ts) it calls, in the same order; everything it reads is an
//! argument, it writes nothing and calls nothing outside.
//!
//! Cryptographic signature checks stay with the caller, as facts: a `StoredSig` says "this stored signature by this key
//! verifies over this 32-byte message" (ES256 by WebCrypto or @simplewebauthn, ML-DSA by libcrux). The core decides
//! which message each signature must be over: the approval challenge SHA-256("purser/approve/v1" || terms_sha256), with
//! terms_sha256 the SHA-256 the core itself computes over the stored canonical terms. This is the TLA+ model's view
//! (formal/ApprovalGuard.tla: "signatures are facts, not bits").
//!
//! Not ported (the TypeScript guard checks them; this core neither checks nor claims them): the canary, the hub gate,
//! the payee check of v2 terms, the second channel, the measured engine, the AP2 mandate chain, the browser-confirmed
//! (SPC) rule, the security key of a high-risk approval, batches and owners_execute (refused here as `NotPorted`), and
//! `loosens` (the caller states it in `TermsFacts::loosens`).
#![no_std]
#![forbid(unsafe_code)]

pub mod terms;
#[cfg(kani)]
mod proofs;

use sha2::{Digest, Sha256};
pub use terms::{facts_of, TermsError, TermsFacts};

pub type Hash = [u8; 32];
pub type KeyId = u16;
pub type Person = u16;
/// A notary, 0..8 (a bit of `NotaryTier::from`).
pub type NotaryId = u8;

/// The approval challenge's domain tag (src/lib/challengeDomain.ts APPROVE_TAG).
pub const APPROVE_TAG: &[u8] = b"purser/approve/v1";

/// SHA-256 of the concatenation of `parts`.
pub fn sha256(parts: &[&[u8]]) -> Hash {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

/// Whether two hashes are equal, compared as four 64-bit words (no byte loop: a model checker reasons about it at once).
#[inline]
pub fn eq32(a: &Hash, b: &Hash) -> bool {
    let w = |h: &Hash, i: usize| u64::from_le_bytes([h[i], h[i + 1], h[i + 2], h[i + 3], h[i + 4], h[i + 5], h[i + 6], h[i + 7]]);
    w(a, 0) == w(b, 0) && w(a, 8) == w(b, 8) && w(a, 16) == w(b, 16) && w(a, 24) == w(b, 24)
}

/// Whether an optional hash is `Some` and equal to `b`.
#[inline]
pub fn eq_opt(a: &Option<Hash>, b: &Hash) -> bool {
    match a {
        Some(a) => eq32(a, b),
        None => false,
    }
}

/// What an approval passkey signs for terms whose SHA-256 is `terms_sha256`: SHA-256("purser/approve/v1" || its 32 bytes).
pub fn approval_challenge(terms_sha256: &Hash) -> Hash {
    sha256(&[APPROVE_TAG, terms_sha256])
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum Kind {
    InvoicePayment,
    SupplierPayment,
    BankFilePayment,
    McpFirewallCall,
    PolicyChange,
    /// A kind that moves no money out (payee_add, agent_onboard, ...; NO_MONEY_OUT_KINDS without the two above).
    NoMoneyOut,
    /// A batch, owners_execute or unknown kind: this core does not decide it.
    Unsupported,
}

impl Kind {
    /// The kinds Purser's code may pay alone (ALONE_KINDS).
    pub fn alone(self) -> bool {
        matches!(self, Kind::InvoicePayment | Kind::SupplierPayment)
    }
    /// The kinds with a cancel window (COOLDOWN_KINDS, without the batch).
    pub fn cooldown(self) -> bool {
        matches!(self, Kind::InvoicePayment | Kind::SupplierPayment | Kind::BankFilePayment | Kind::McpFirewallCall)
    }
    /// The kinds the notaries co-sign when above the first tier (not NO_MONEY_OUT_KINDS).
    pub fn money_out(self) -> bool {
        matches!(self, Kind::InvoicePayment | Kind::SupplierPayment | Kind::BankFilePayment)
    }
    /// The kinds that pay a bill through a payout row (the executors' "another payout for the same bill").
    pub fn pays_bill(self) -> bool {
        matches!(self, Kind::InvoicePayment | Kind::SupplierPayment | Kind::BankFilePayment)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum Status {
    PendingApproval,
    Approved,
    Rejected,
    Expired,
    Superseded,
    Executing,
    Executed,
    Failed,
    NeedsReapproval,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum Method {
    Passkey,
    /// Approved by Purser's code within the limit to pay alone (POLICY_METHOD).
    Policy,
    /// A typed hash prefix (cli, web, telegram): counts only while no passkey was ever enrolled.
    TypedPrefix,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct Limit {
    pub currency: [u8; 3],
    pub cents: u64,
}

/// The proposal.within_limit record of a code approval, and the limit in force when it was made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct WithinRecord {
    pub terms_sha256: Hash,
    /// None: no limit to pay alone was in force then.
    pub limit: Option<Limit>,
    /// The signed limit's own passkey signature verified (or the limit is the labelled system default).
    pub limit_signed: bool,
    /// The agent's task mandate allowed it then (aloneGate().executionRefusal is null).
    pub mandate_ok: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ApprovalRow<'a> {
    /// decision = 'APPROVED'.
    pub approved: bool,
    pub approved_sha256: Hash,
    pub method: Method,
    pub approved_at_ms: i64,
    /// How many different people the approver column names ("max (passkey) + anna (passkey)": 2).
    pub people_named: u8,
    /// The keys of the stored assertions filed for this approval (passkey_assertions.credential_id).
    pub keys: &'a [KeyId],
    pub within: Option<WithinRecord>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum Leg {
    Es256,
    MlDsa,
}

/// A stored signature that verifies, by `key`'s pinned public key, over `message` (checked by the caller).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct StoredSig {
    pub leg: Leg,
    pub key: KeyId,
    pub message: Hash,
}

/// A row of the passkeys table.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct KeyRow {
    pub id: KeyId,
    pub person: Person,
    /// The enrolment ceremony's seal verifies (src/passkey/seal.ts): not a row written into the ledger.
    pub sealed: bool,
    /// status = 'ACTIVE' (not revoked, replaced or erased).
    pub active: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum KeyType {
    Classical,
    Hybrid,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum LogEntry {
    Enrol { key: KeyId, ty: KeyType, endorsed: bool },
    Revoke { key: KeyId },
}

/// The approver-key log (key transparency, src/keylog/log.ts), as Purser was served it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KeyLog<'a> {
    /// The company keeps a log (a no-op while off for this ledger).
    pub on: bool,
    /// The served log is consistent with the head the witness and the CFO's devices hold.
    pub consistent: bool,
    pub entries: &'a [LogEntry],
    /// Operator-enrolled keys whose cooling-off ended unvetoed.
    pub cooled: &'a [KeyId],
}

/// A stored notary co-signature row; `valid`: its signature verifies by that notary's pinned key over `terms_sha256`
/// and this payout's request id (checked by the caller).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct CosigRow {
    pub notary: NotaryId,
    pub terms_sha256: Hash,
    pub valid: bool,
}

/// A quorum tier: above `above_cents` (in the policy's currency), `k` distinct notaries of the set `from` (a bit mask).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct NotaryTier {
    pub above_cents: u64,
    pub k: u8,
    pub from: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct NotaryPolicy<'a> {
    pub currency: [u8; 3],
    /// Ascending by `above_cents`.
    pub tiers: &'a [NotaryTier],
    /// The notary policy on record stands (policyRefusal is null).
    pub stands: bool,
}

/// The new-payee cooling-off of the terms' payee (src/policy/payeeCooling.ts).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum PayeeState {
    /// A payee long known: no cooling-off.
    Established,
    /// A new payee with no cooling record: never paid.
    Unknown,
    /// A new or changed account cooling off until `not_before_ms`.
    Cooling { not_before_ms: i64 },
    /// The CFO vetoed it.
    Vetoed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub enum PayoutStatus {
    Submitting,
    Recorded,
    Paid,
    Cancelled,
    Failed,
    Returned,
    Refunded,
}

/// A row of the payout ledger (transfers).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct PayoutRow {
    pub bill: Hash,
    pub request_id: Hash,
    pub approval_sha256: Hash,
    pub status: PayoutStatus,
}

/// The time, as the secure clock gives it (src/time/secureClock.ts): `floor_ms` and `ceiling_ms` from a verified
/// Roughtime quorum, `fresh` whether one was measured recently enough.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(kani, derive(kani::Arbitrary))]
pub struct Clock {
    pub now_ms: i64,
    pub floor_ms: Option<i64>,
    pub ceiling_ms: Option<i64>,
    pub fresh: bool,
}

impl Clock {
    /// Expiry is judged on the later of the clock and the verified floor.
    pub fn expiry_ms(&self) -> i64 {
        match self.floor_ms {
            Some(f) if f > self.now_ms => f,
            _ => self.now_ms,
        }
    }
    /// A wait is judged on the earlier of the clock and the verified ceiling.
    pub fn waiting_ms(&self) -> i64 {
        match self.ceiling_ms {
            Some(c) if c < self.now_ms => c,
            _ => self.now_ms,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Policy<'a> {
    /// time.secure_required: nothing begins without a fresh Roughtime quorum.
    pub secure_time_required: bool,
    /// The cancel window this approval runs under, in milliseconds (0: none).
    pub cancel_window_ms: i64,
    /// Four eyes applies to these signed terms: two different people sign.
    pub four_eyes: bool,
    /// The company bound a post-quantum leg: an ML-DSA signature over the same challenge is required too.
    pub pq_leg_required: bool,
    pub notary: Option<NotaryPolicy<'a>>,
    /// A cooling payee may be paid up to this amount (the micro-verification's small amount).
    pub small_amount_cents: u64,
}

/// Everything the guard reads besides the terms text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Input<'a> {
    pub status: Status,
    /// A restart resumes this EXECUTING proposal (`resuming.has`).
    pub resuming: bool,
    /// proposals.terms_sha256: the hash column beside the terms.
    pub column_sha256: Hash,
    /// proposals.expires_at: a copy the hash does not cover.
    pub column_expires_at_ms: i64,
    pub approval: Option<ApprovalRow<'a>>,
    pub sigs: &'a [StoredSig],
    pub keys: &'a [KeyRow],
    pub log: KeyLog<'a>,
    pub cosigs: &'a [CosigRow],
    pub payee: PayeeState,
    /// The bill these terms pay (the invoice key, src/lib/invoiceKey.ts).
    pub bill: Hash,
    pub ledger: &'a [PayoutRow],
    pub clock: Clock,
    /// The audit chain verifies (auditChainRefusal is null).
    pub audit_chain_intact: bool,
    /// The ledger matches its latest signed checkpoint, or no checkpoint key is configured.
    pub checkpoint_ok: bool,
    pub policy: Policy<'a>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// A new execution: the proposal moves to EXECUTING.
    Begin,
    /// A restart's resume of an EXECUTING proposal: no new transition; the executor looks its request id up first.
    Resume,
}

/// Execution may go on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Go {
    pub mode: Mode,
    /// False when a key behind the approval stopped since it signed (signerStopped): the run may adopt exactly the
    /// payout already under its request id, never send a new one.
    pub may_send: bool,
}

/// Which refusal applies, in the order beginExecution checks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// Terms this core does not decide (a batch, owners_execute, unknown kind), or terms that give no facts.
    NotPorted,
    Expired,
    SecureTime,
    LedgerTampered,
    Unanchored,
    CancelWindow,
    NotRunnable,
    NoApproval,
    Hash,
    /// No key behind the approval stands: unknown, unsealed, revoked, not active in a consistent log, of a type the
    /// tenant no longer allows.
    Key,
    /// The key stands but a leg its type requires does not verify over exactly these terms.
    Legs,
    /// Fewer different people signed than the approval names or four eyes needs.
    People,
    /// A code approval that does not stand: no record, no limit, not within it, a kind never paid alone.
    WithinLimit,
    /// A typed hash prefix after a passkey was enrolled.
    TypedPrefix,
    Quorum,
    Payee,
    /// Another live payout for the same bill, or under the same request id from another approval.
    OtherPayout,
}

pub type Verdict = Result<Go, Refusal>;

/// The decision over the stored canonical terms `text`: hashes them, reads their facts, and decides.
pub fn decide(input: &Input, text: &[u8], loosens: bool) -> Verdict {
    let sha = sha256(&[text]);
    let facts = match facts_of(text, sha, loosens) {
        Ok(f) => f,
        Err(_) => return Err(Refusal::NotPorted),
    };
    decide_facts(input, &facts, &approval_challenge(&facts.sha256))
}

/// The tightening policy change: a stop, a pause, a lower limit. It moves no money and must work in an incident.
pub fn tightening_policy_change(f: &TermsFacts) -> bool {
    f.kind == Kind::PolicyChange && !f.loosens
}

fn exempt_from_secure_time(f: &TermsFacts) -> bool {
    if cfg!(feature = "mut_no_policy_exempt") {
        return false;
    }
    tightening_policy_change(f)
}

/// The decision, once the terms' facts are read and `challenge` = approval_challenge(facts.sha256) is computed.
/// (Kani reasons about it with `challenge` arbitrary, so the proofs hold for any hash function.)
pub fn decide_facts(input: &Input, f: &TermsFacts, challenge: &Hash) -> Verdict {
    if f.kind == Kind::Unsupported {
        return Err(Refusal::NotPorted);
    }
    let resume = input.status == Status::Executing && input.resuming;
    let approved_or_failed = matches!(input.status, Status::Approved | Status::Failed);
    // Expiry: the earlier of the signed expiry and the column, on the later of the clock and the verified floor.
    if approved_or_failed {
        let signed = if f.expires_at_ms < input.column_expires_at_ms { f.expires_at_ms } else { input.column_expires_at_ms };
        if signed <= input.clock.expiry_ms() {
            return Err(Refusal::Expired);
        }
    }
    // Secure time: with time.secure_required, nothing begins without a fresh quorum; a resume goes on, and a policy
    // change that only tightens (the emergency stop, a pause) goes on.
    if !resume && input.policy.secure_time_required && !input.clock.fresh && !exempt_from_secure_time(f) {
        return Err(Refusal::SecureTime);
    }
    // The audit chain: nothing runs on a log that no longer verifies, except a policy change, and a resume.
    if f.kind != Kind::PolicyChange && !resume && !input.audit_chain_intact {
        return Err(Refusal::LedgerTampered);
    }
    // The signed checkpoint: a payment, or a policy change that loosens anything, needs it; a resume is not checked.
    if !resume && (f.kind != Kind::PolicyChange || f.loosens) && !input.checkpoint_ok {
        return Err(Refusal::Unanchored);
    }
    // The cancel window: a wait for an approved payment approved by a person.
    let window = |a: &ApprovalRow| -> bool {
        input.status == Status::Approved
            && f.kind.cooldown()
            && a.method != Method::Policy
            && input.policy.cancel_window_ms > 0
            && input.clock.waiting_ms() < a.approved_at_ms.saturating_add(input.policy.cancel_window_ms)
    };
    if let Some(a) = &input.approval {
        if a.approved && window(a) {
            return Err(Refusal::CancelWindow);
        }
    }
    // The guard proper (inside the write lock in the TypeScript).
    if !approved_or_failed && !resume {
        return Err(Refusal::NotRunnable);
    }
    let a = match &input.approval {
        Some(a) if a.approved => a,
        _ => return Err(Refusal::NoApproval),
    };
    if !cfg!(feature = "mut_no_hash") && (!eq32(&f.sha256, &input.column_sha256) || !eq32(&f.sha256, &a.approved_sha256)) {
        return Err(Refusal::Hash);
    }
    let begun = resume || input.status == Status::Executed || (input.status == Status::Failed && payout_under_way(input, f));
    let (live, as_signed) = signature(input, a, f, challenge);
    if !resume {
        if begun { as_signed? } else { live? };
        quorum(input, f)?;
        payee(input, f)?;
    }
    // The executor's precondition: at most one live payout per bill.
    if f.kind.pays_bill() && !cfg!(feature = "mut_no_bill") && other_payout(input, a, f) {
        return Err(Refusal::OtherPayout);
    }
    // signerStopped: before a resend, the keys behind a passkey approval must still stand, read live.
    let may_send = a.method != Method::Passkey || live.is_ok();
    Ok(Go { mode: if resume { Mode::Resume } else { Mode::Begin }, may_send })
}

/// A payout of this payment that may have sent money (payoutUnderWay): a row under its request id not in a state
/// that sent nothing.
pub fn payout_under_way(input: &Input, f: &TermsFacts) -> bool {
    let rid = match f.request_id {
        Some(r) => r,
        None => return false,
    };
    input.ledger.iter().any(|r| {
        eq32(&r.request_id, &rid)
            && !matches!(r.status, PayoutStatus::Cancelled | PayoutStatus::Failed | PayoutStatus::Returned | PayoutStatus::Refunded)
    })
}

/// Another live payout for the same bill (otherPayoutForBill): a row not cancelled, under this request id or for this
/// bill, that is not this approval's own payout.
pub fn other_payout(input: &Input, a: &ApprovalRow, f: &TermsFacts) -> bool {
    input.ledger.iter().any(|r| {
        let same_rid = eq_opt(&f.request_id, &r.request_id);
        let mine = same_rid && eq32(&r.approval_sha256, &a.approved_sha256);
        !mine && r.status != PayoutStatus::Cancelled && (same_rid || eq32(&r.bill, &input.bill))
    })
}

/// What the key log says of key `k`, read once per decision.
#[derive(Clone, Copy)]
struct Logged {
    enrolled: Option<(KeyType, bool)>,
    revoked: bool,
    cooled: bool,
}

fn logged(log: &KeyLog, k: KeyId) -> Logged {
    let mut l = Logged { enrolled: None, revoked: false, cooled: log.cooled.contains(&k) };
    for e in log.entries {
        match *e {
            LogEntry::Enrol { key, ty, endorsed } if key == k && l.enrolled.is_none() => l.enrolled = Some((ty, endorsed)),
            LogEntry::Revoke { key } if key == k => l.revoked = true,
            _ => {}
        }
    }
    l
}

/// The tenant went hybrid: a hybrid key the CFO endorsed is in the log.
pub fn tenant_hybrid(log: &KeyLog) -> bool {
    log.entries.iter().any(|e| matches!(*e, LogEntry::Enrol { ty: KeyType::Hybrid, endorsed: true, .. }))
}

/// Whether key `k` stands behind an approval, (read live, read as it was when it signed): its row is sealed (and
/// ACTIVE, live); with the log on, the log is consistent and holds `k` enrolled (not revoked, live), endorsed or past
/// its cooling-off, and of a type the tenant allows.
fn key_stands(input: &Input, row: Option<&KeyRow>, l: &Logged, hybrid: bool) -> (bool, bool) {
    let row = match row {
        Some(r) if r.sealed => r,
        _ => return (false, false),
    };
    let revocation_checked = !cfg!(feature = "mut_no_revocation");
    let log = &input.log;
    let in_log = if !log.on {
        true
    } else {
        match l.enrolled {
            Some((ty, endorsed)) => log.consistent && (endorsed || l.cooled) && !(hybrid && ty != KeyType::Hybrid),
            None => false,
        }
    };
    let live = in_log && !(revocation_checked && (!row.active || (log.on && l.revoked)));
    (live, in_log)
}

/// Whether `k`'s signatures of every leg its type requires verify over `challenge`.
fn legs_verify(input: &Input, k: KeyId, l: &Logged, hybrid: bool, challenge: &Hash) -> bool {
    let mut es = false;
    let mut ml = false;
    for s in input.sigs {
        if s.key == k && eq32(&s.message, challenge) {
            match s.leg {
                Leg::Es256 => es = true,
                Leg::MlDsa => ml = true,
            }
        }
    }
    let ml_by_log = input.log.on && (hybrid || matches!(l.enrolled, Some((KeyType::Hybrid, _))));
    es && (!(ml_by_log || input.policy.pq_leg_required) || ml)
}

/// The signature check (approvalSignatureRefusal), read live (a key revoked since signs nothing that has not begun)
/// and read as signed (a payment already under way keeps the signatures it began on), in one pass.
fn signature(input: &Input, a: &ApprovalRow, f: &TermsFacts, challenge: &Hash) -> (Result<(), Refusal>, Result<(), Refusal>) {
    if cfg!(feature = "mut_no_signature") {
        return (Ok(()), Ok(()));
    }
    match a.method {
        Method::Passkey => {
            let hybrid = tenant_hybrid(&input.log);
            // Distinct people among the keys that stand and whose legs verify over exactly these terms.
            let mut live_people: [Person; 2] = [0; 2];
            let mut any_people: [Person; 2] = [0; 2];
            let (mut nl, mut na) = (0usize, 0usize);
            let (mut live_problem, mut any_problem) = (Refusal::Key, Refusal::Key);
            for &k in a.keys.iter().take(2) {
                let row = input.keys.iter().find(|r| r.id == k);
                let l = logged(&input.log, k);
                let (live, any) = key_stands(input, row, &l, hybrid);
                if !any {
                    continue;
                }
                let legs = legs_verify(input, k, &l, hybrid, challenge);
                let p = row.map(|r| r.person).unwrap_or(0);
                if !legs {
                    any_problem = Refusal::Legs;
                    if live {
                        live_problem = Refusal::Legs;
                    }
                    continue;
                }
                if !any_people[..na].contains(&p) {
                    any_people[na] = p;
                    na += 1;
                }
                if live && !live_people[..nl].contains(&p) {
                    live_people[nl] = p;
                    nl += 1;
                }
            }
            let mut needs = if a.people_named == 0 { 1 } else { a.people_named as usize };
            if input.policy.four_eyes && needs < 2 {
                needs = 2;
            }
            let verdict = |n: usize, problem: Refusal| {
                if n == 0 {
                    Err(problem)
                } else if n < needs {
                    Err(Refusal::People)
                } else {
                    Ok(())
                }
            };
            (verdict(nl, live_problem), verdict(na, any_problem))
        }
        Method::Policy => {
            let r = match (&a.within, a.within.and_then(|r| r.limit)) {
                (Some(r), Some(l)) => (r, l),
                _ => return (Err(Refusal::WithinLimit), Err(Refusal::WithinLimit)),
            };
            let (r, limit) = r;
            let within = limit.cents > 0
                && f.currency == Some(limit.currency)
                && matches!(f.amount_cents, Some(c) if c <= limit.cents);
            if !f.kind.alone() || f.two_people || !eq32(&r.terms_sha256, &a.approved_sha256) || !within || !r.limit_signed || !r.mandate_ok {
                return (Err(Refusal::WithinLimit), Err(Refusal::WithinLimit));
            }
            (Ok(()), Ok(()))
        }
        Method::TypedPrefix => {
            // decide() refuses one while a passkey is active; none counts once a passkey was enrolled (any row: this
            // core is stricter than the TypeScript, which still counts one if every key was enrolled after it and is
            // no longer active).
            let v = if input.keys.is_empty() { Ok(()) } else { Err(Refusal::TypedPrefix) };
            (v, v)
        }
    }
}

/// The notary tier of these terms, or None (tier A: the CFO alone). Another currency or an unreadable amount counts as
/// the highest tier (tierOf).
pub fn tier_of<'a>(p: &NotaryPolicy<'a>, f: &TermsFacts) -> Option<&'a NotaryTier> {
    let amount = match (f.amount_cents, f.currency) {
        (Some(a), Some(c)) if c == p.currency => a,
        _ => return p.tiers.last(),
    };
    p.tiers.iter().filter(|t| amount > t.above_cents).last()
}

fn quorum(input: &Input, f: &TermsFacts) -> Result<(), Refusal> {
    let p = match &input.policy.notary {
        Some(p) => p,
        None => return Ok(()),
    };
    if !f.kind.money_out() {
        return Ok(());
    }
    if !p.stands {
        return Err(Refusal::Quorum);
    }
    let tier = match tier_of(p, f) {
        Some(t) => t,
        None => return Ok(()),
    };
    // Distinct notaries of the tier whose co-signature verifies over exactly these terms.
    let mut seen: u8 = 0;
    for c in input.cosigs {
        if c.notary < 8 && tier.from & (1 << c.notary) != 0 && eq32(&c.terms_sha256, &f.sha256) && c.valid {
            seen |= 1 << c.notary;
        }
    }
    if (seen.count_ones() as u8) < tier.k {
        return Err(Refusal::Quorum);
    }
    Ok(())
}

fn payee(input: &Input, f: &TermsFacts) -> Result<(), Refusal> {
    if !f.kind.money_out() {
        return Ok(());
    }
    let small = matches!(f.amount_cents, Some(c) if c <= input.policy.small_amount_cents);
    match input.payee {
        PayeeState::Established => Ok(()),
        PayeeState::Cooling { not_before_ms } if input.clock.waiting_ms() >= not_before_ms || small => Ok(()),
        _ => Err(Refusal::Payee),
    }
}

/// The ledger after a `Begin` of these terms: the proposal is EXECUTING, and the executor writes its payout row
/// SUBMITTING before the bank is called (invariant 3). Used by the proofs of "never twice".
pub fn submitting_row(input: &Input, a: &ApprovalRow, f: &TermsFacts) -> Option<PayoutRow> {
    f.request_id.map(|rid| PayoutRow { bill: input.bill, request_id: rid, approval_sha256: a.approved_sha256, status: PayoutStatus::Submitting })
}
