// The guard core on concrete ledgers: refusals first (a cent changed, a wrong policy, a revoked key, a second payout
// for one bill, a stop under a stale clock), then what passes. Test money only: a /try-style test company's terms.
use purser_guard_core::*;

const T0: i64 = 1_796_378_400_000; // 2026-12-04T10:00:00Z
const MIN: i64 = 60_000;

fn terms(amount: &str, kind: &str) -> String {
    format!(
        "{{\"amount\":\"{amount}\",\"currency\":\"EUR\",\"expires_at\":\"2026-12-04T11:00:00Z\",\"invoice_no\":\"BTX-1\",\"kind\":\"{kind}\",\"proposal_id\":\"P-0001\",\"schema\":\"kit11.approval-terms/v1\",\"transfer_request_id\":\"r-btx-1\",\"vendor\":\"Bergtex Textil GmbH\"}}"
    )
}

fn h(text: &str) -> Hash {
    sha256(&[text.as_bytes()])
}

struct Case {
    text: String,
    approved_over: Hash,
    column: Hash,
    status: Status,
    method: Method,
    keys: Vec<KeyRow>,
    appr_keys: Vec<KeyId>,
    sigs: Vec<StoredSig>,
    entries: Vec<LogEntry>,
    log_on: bool,
    ledger: Vec<PayoutRow>,
    clock: Clock,
    secure_required: bool,
    within: Option<WithinRecord>,
    notary: bool,
    cosigs: Vec<CosigRow>,
    payee: PayeeState,
    loosens: bool,
}

/// The CFO (key 1, person 1) signed exactly these terms with a sealed, active passkey; nothing else is in the way.
fn signed(text: &str) -> Case {
    let sha = h(text);
    Case {
        text: text.to_string(),
        approved_over: sha,
        column: sha,
        status: Status::Approved,
        method: Method::Passkey,
        keys: vec![KeyRow { id: 1, person: 1, sealed: true, active: true }],
        appr_keys: vec![1],
        sigs: vec![StoredSig { leg: Leg::Es256, key: 1, message: approval_challenge(&sha) }],
        entries: vec![LogEntry::Enrol { key: 1, ty: KeyType::Classical, endorsed: true }],
        log_on: true,
        ledger: vec![],
        clock: Clock { now_ms: T0, floor_ms: None, ceiling_ms: None, fresh: true },
        secure_required: false,
        within: None,
        notary: false,
        cosigs: vec![],
        payee: PayeeState::Established,
        loosens: false,
    }
}

const TIERS: [NotaryTier; 2] = [NotaryTier { above_cents: 100_000, k: 1, from: 0b011 }, NotaryTier { above_cents: 1_000_000, k: 2, from: 0b111 }];

fn run(c: &Case) -> Verdict {
    let input = Input {
        status: c.status,
        resuming: false,
        column_sha256: c.column,
        column_expires_at_ms: T0 + 60 * MIN,
        approval: Some(ApprovalRow {
            approved: true,
            approved_sha256: c.approved_over,
            method: c.method,
            approved_at_ms: T0 - 30 * MIN,
            people_named: 1,
            keys: &c.appr_keys,
            within: c.within,
        }),
        sigs: &c.sigs,
        keys: &c.keys,
        log: KeyLog { on: c.log_on, consistent: true, entries: &c.entries, cooled: &[] },
        cosigs: &c.cosigs,
        payee: c.payee,
        bill: sha256(&[b"bill:BTX-1"]),
        ledger: &c.ledger,
        clock: c.clock,
        audit_chain_intact: true,
        checkpoint_ok: true,
        policy: Policy {
            secure_time_required: c.secure_required,
            cancel_window_ms: 10 * MIN,
            four_eyes: false,
            pq_leg_required: false,
            notary: if c.notary { Some(NotaryPolicy { currency: *b"EUR", tiers: &TIERS, stands: true }) } else { None },
            small_amount_cents: 100,
        },
    };
    decide(&input, c.text.as_bytes(), c.loosens)
}

const BEGIN: Verdict = Ok(Go { mode: Mode::Begin, may_send: true });

#[test]
fn a_cent_changed_after_the_signature_is_refused() {
    let signed_text = terms("12.00", "invoice_payment");
    // The stored terms are edited by one cent; the hash column left as signed.
    let mut c = signed(&signed_text);
    c.text = terms("12.01", "invoice_payment");
    assert_eq!(run(&c), Err(Refusal::Hash));
    // Edited, with the hash column rewritten to match: the approval still names the signed hash.
    c.column = h(&c.text);
    assert_eq!(run(&c), Err(Refusal::Hash));
    // Edited, with the column and the approval row rewritten: the key stands, but its stored signature is over the
    // signed terms only, so no leg verifies over these.
    c.approved_over = h(&c.text);
    assert_eq!(run(&c), Err(Refusal::Legs));
}

#[test]
fn a_signature_over_the_raw_hash_or_a_sign_in_challenge_does_not_approve() {
    let text = terms("12.00", "invoice_payment");
    let mut c = signed(&text);
    c.sigs[0].message = h(&text); // v0: the raw hash, not the domain-separated challenge
    assert_eq!(run(&c), Err(Refusal::Legs));
    c.sigs[0].message = sha256(&[b"purser/signin/v1", &h(&text)]);
    assert_eq!(run(&c), Err(Refusal::Legs));
}

#[test]
fn a_revoked_key_approves_nothing() {
    let text = terms("12.00", "invoice_payment");
    let mut c = signed(&text);
    c.keys[0].active = false;
    assert_eq!(run(&c), Err(Refusal::Key));
    let mut c = signed(&text);
    c.entries.push(LogEntry::Revoke { key: 1 });
    assert_eq!(run(&c), Err(Refusal::Key));
    // A key never sealed by the enrolment ceremony (written into the table) signs nothing either.
    let mut c = signed(&text);
    c.keys[0].sealed = false;
    assert_eq!(run(&c), Err(Refusal::Key));
    // A failed payment whose payout may be out keeps its signatures, but may only adopt that payout: never send.
    let mut c = signed(&text);
    c.status = Status::Failed;
    c.keys[0].active = false;
    c.ledger.push(PayoutRow { bill: sha256(&[b"bill:BTX-1"]), request_id: sha256(&[b"r-btx-1"]), approval_sha256: h(&text), status: PayoutStatus::Submitting });
    assert_eq!(run(&c), Ok(Go { mode: Mode::Begin, may_send: false }));
}

#[test]
fn a_wrong_policy_is_refused() {
    // Code approved it within a limit in another currency, or a lower one, or with no limit in force: refused.
    let text = terms("12.00", "invoice_payment");
    let mut c = signed(&text);
    c.method = Method::Policy;
    c.sigs.clear();
    let rec = |currency: [u8; 3], cents: u64| Some(WithinRecord { terms_sha256: h(&text), limit: Some(Limit { currency, cents }), limit_signed: true, mandate_ok: true });
    c.within = rec(*b"USD", 50_000);
    assert_eq!(run(&c), Err(Refusal::WithinLimit));
    c.within = rec(*b"EUR", 1_199);
    assert_eq!(run(&c), Err(Refusal::WithinLimit));
    c.within = Some(WithinRecord { terms_sha256: h(&text), limit: None, limit_signed: true, mandate_ok: true });
    assert_eq!(run(&c), Err(Refusal::WithinLimit));
    // The limit's own signature does not verify.
    c.within = Some(WithinRecord { terms_sha256: h(&text), limit: Some(Limit { currency: *b"EUR", cents: 50_000 }), limit_signed: false, mandate_ok: true });
    assert_eq!(run(&c), Err(Refusal::WithinLimit));
    // A kind never paid alone.
    let fx = terms("12.00", "bank_file_payment");
    let mut d = signed(&fx);
    d.method = Method::Policy;
    d.within = Some(WithinRecord { terms_sha256: h(&fx), limit: Some(Limit { currency: *b"EUR", cents: 50_000 }), limit_signed: true, mandate_ok: true });
    assert_eq!(run(&d), Err(Refusal::WithinLimit));
    // Within: it begins with no passkey signature at all.
    c.within = rec(*b"EUR", 1_200);
    assert_eq!(run(&c), BEGIN);
    // Above the notaries' first tier: a quorum, whoever approved it.
    let big = terms("2000.00", "invoice_payment");
    let mut n = signed(&big);
    n.notary = true;
    assert_eq!(run(&n), Err(Refusal::Quorum));
    n.cosigs.push(CosigRow { notary: 2, terms_sha256: h(&big), valid: true }); // N3 does not count in tier B
    assert_eq!(run(&n), Err(Refusal::Quorum));
    n.cosigs.push(CosigRow { notary: 0, terms_sha256: h(&terms("1999.99", "invoice_payment")), valid: true }); // other terms
    assert_eq!(run(&n), Err(Refusal::Quorum));
    n.cosigs.push(CosigRow { notary: 1, terms_sha256: h(&big), valid: true });
    assert_eq!(run(&n), BEGIN);
}

#[test]
fn never_twice_for_one_bill() {
    let text = terms("12.00", "invoice_payment");
    let mut c = signed(&text);
    assert_eq!(run(&c), BEGIN);
    // Another proposal for the same bill already has a live payout: refused.
    c.ledger.push(PayoutRow { bill: sha256(&[b"bill:BTX-1"]), request_id: sha256(&[b"r-other"]), approval_sha256: sha256(&[b"other terms"]), status: PayoutStatus::Submitting });
    assert_eq!(run(&c), Err(Refusal::OtherPayout));
    // Cancelled, it no longer counts.
    c.ledger[0].status = PayoutStatus::Cancelled;
    assert_eq!(run(&c), BEGIN);
    // The same proposal, begun: never begins again.
    let mut again = signed(&text);
    again.status = Status::Executing;
    assert_eq!(run(&again), Err(Refusal::NotRunnable));
}

#[test]
fn a_stop_runs_under_a_stale_clock_and_a_payment_does_not() {
    let stop = "{\"changes\":[{\"from\":\"off\",\"key\":\"payments.stopped\",\"to\":\"on\"}],\"expires_at\":\"2026-12-04T11:00:00Z\",\"kind\":\"policy_change\",\"proposal_id\":\"P-0002\",\"schema\":\"kit11.approval-terms/v1\"}";
    let stale = Clock { now_ms: T0, floor_ms: None, ceiling_ms: None, fresh: false };
    let mut c = signed(stop);
    c.secure_required = true;
    c.clock = stale;
    c.notary = true;
    assert_eq!(run(&c), BEGIN);
    // A policy change that loosens anything needs the fresh time.
    c.loosens = true;
    assert_eq!(run(&c), Err(Refusal::SecureTime));
    // A payment needs it too.
    let mut p = signed(&terms("12.00", "invoice_payment"));
    p.secure_required = true;
    p.clock = stale;
    assert_eq!(run(&p), Err(Refusal::SecureTime));
    // A stop still needs the CFO's signature over exactly its terms.
    let mut u = signed(stop);
    u.sigs.clear();
    assert_eq!(run(&u), Err(Refusal::Legs));
}

/// B1 (docs/security/verified-core.md, "Where the core and the kept rule differ"): the TypeScript guard also lets the
/// CFO's passkey switch secure time off alone without a quorum (secureTimeExempt); the core does not model that
/// exemption and refuses it. The core is stricter there, never weaker: every loosening policy change, whatever the
/// approval method, waits for a fresh quorum here.
#[test]
fn b1_the_core_refuses_switching_secure_time_off_without_a_quorum() {
    let off = "{\"changes\":[{\"from\":\"on\",\"key\":\"time.secure_required\",\"to\":\"off\"}],\"expires_at\":\"2026-12-04T11:00:00Z\",\"kind\":\"policy_change\",\"proposal_id\":\"P-0003\",\"schema\":\"kit11.approval-terms/v1\"}";
    let stale = Clock { now_ms: T0, floor_ms: None, ceiling_ms: None, fresh: false };
    let mut c = signed(off);
    c.secure_required = true;
    c.clock = stale;
    c.notary = true;
    // The caller states that switching secure time off loosens (src/policy/loosens.ts): refused without a quorum.
    c.loosens = true;
    assert_eq!(run(&c), Err(Refusal::SecureTime));
    // With a fresh quorum it runs, on the CFO's signature over exactly its terms.
    c.clock = Clock { now_ms: T0, floor_ms: None, ceiling_ms: None, fresh: true };
    assert_eq!(run(&c), BEGIN);
    // As the exemption it would be (a change that only tightens), it runs without one: the one difference is B1's.
    c.clock = stale;
    c.loosens = false;
    assert_eq!(run(&c), BEGIN);
}

#[test]
fn the_cancel_window_and_expiry() {
    let text = terms("12.00", "invoice_payment");
    let mut c = signed(&text);
    c.clock.now_ms = T0 - 25 * MIN; // approved 5 minutes ago, window 10
    assert_eq!(run(&c), Err(Refusal::CancelWindow));
    // A clock set forward ends no window early: the verified ceiling holds it.
    c.clock = Clock { now_ms: T0 + 20 * MIN, floor_ms: None, ceiling_ms: Some(T0 - 25 * MIN), fresh: true };
    assert_eq!(run(&c), Err(Refusal::CancelWindow));
    // Expired at 11:00 by the signed terms; a clock set back revives nothing: the verified floor counts.
    c.clock = Clock { now_ms: T0, floor_ms: Some(T0 + 61 * MIN), ceiling_ms: None, fresh: true };
    assert_eq!(run(&c), Err(Refusal::Expired));
}

#[test]
fn a_new_payee_and_the_hybrid_legs() {
    let text = terms("2000.00", "invoice_payment");
    let mut c = signed(&text);
    c.payee = PayeeState::Unknown;
    assert_eq!(run(&c), Err(Refusal::Payee));
    c.payee = PayeeState::Cooling { not_before_ms: T0 + MIN };
    assert_eq!(run(&c), Err(Refusal::Payee));
    c.payee = PayeeState::Vetoed;
    assert_eq!(run(&c), Err(Refusal::Payee));
    c.payee = PayeeState::Cooling { not_before_ms: T0 - MIN };
    assert_eq!(run(&c), BEGIN);
    // The tenant went hybrid: the classical key approves nothing; the hybrid key needs both legs.
    let mut hy = signed(&text);
    hy.entries.push(LogEntry::Enrol { key: 2, ty: KeyType::Hybrid, endorsed: true });
    assert_eq!(run(&hy), Err(Refusal::Key));
    hy.keys.push(KeyRow { id: 2, person: 1, sealed: true, active: true });
    hy.appr_keys = vec![2];
    hy.sigs = vec![StoredSig { leg: Leg::Es256, key: 2, message: approval_challenge(&h(&text)) }];
    assert_eq!(run(&hy), Err(Refusal::Legs));
    hy.sigs.push(StoredSig { leg: Leg::MlDsa, key: 2, message: approval_challenge(&h(&text)) });
    assert_eq!(run(&hy), BEGIN);
}

#[test]
fn terms_the_core_does_not_decide_are_refused() {
    let batch = terms("12.00", "batch_payment");
    assert_eq!(run(&signed(&batch)), Err(Refusal::NotPorted));
    // Not canonical-looking JSON, a number, another schema, a bad expiry: no facts, refused.
    for bad in [
        "[]",
        "{\"amount\":12,\"expires_at\":\"2026-12-04T11:00:00Z\",\"kind\":\"invoice_payment\",\"schema\":\"kit11.approval-terms/v1\"}",
        "{\"expires_at\":\"2026-12-04T11:00:00Z\",\"kind\":\"invoice_payment\",\"schema\":\"kit11.approval-terms/v9\"}",
        "{\"expires_at\":\"2026-13-04T11:00:00Z\",\"kind\":\"invoice_payment\",\"schema\":\"kit11.approval-terms/v1\"}",
        "{\"expires_at\":\"2026-12-04T11:00:00Z\",\"kind\":\"invoice_payment\",\"schema\":\"kit11.approval-terms/v1\"} x",
    ] {
        assert_eq!(run(&signed(bad)), Err(Refusal::NotPorted), "{bad}");
    }
}

#[test]
fn the_terms_reader_follows_the_typescript_rules() {
    use purser_guard_core::terms::{iso_utc_ms, plain_cents};
    assert_eq!(plain_cents(b"12.00"), Some(1200));
    assert_eq!(plain_cents(b"000000001.05"), Some(105));
    assert_eq!(plain_cents(b"999999999.99"), Some(99_999_999_999));
    for bad in [&b"1234567890.00"[..], b"12.0", b"12", b".50", b"-1.00", b"1e2.00", b"12.000", b" 12.00"] {
        assert_eq!(plain_cents(bad), None);
    }
    assert_eq!(iso_utc_ms(b"2026-12-04T10:00:00Z"), Some(T0));
    assert_eq!(iso_utc_ms(b"2026-12-04T10:00:00.250Z"), Some(T0 + 250));
    assert_eq!(iso_utc_ms(b"1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(iso_utc_ms(b"2024-02-29T00:00:00Z"), Some(1_709_164_800_000));
    for bad in [&b"2025-02-29T00:00:00Z"[..], b"2026-12-04T24:00:00Z", b"2026-12-04 10:00:00Z", b"2026-12-04T10:00:00", b"2026-12-04T10:00:00+00:00"] {
        assert_eq!(iso_utc_ms(bad), None);
    }
    let f = facts_of(terms("12.00", "invoice_payment").as_bytes(), [0; 32], false).unwrap();
    assert_eq!((f.kind, f.amount_cents, f.currency, f.expires_at_ms), (Kind::InvoicePayment, Some(1200), Some(*b"EUR"), T0 + 60 * MIN));
    assert_eq!(f.request_id, Some(sha256(&[b"r-btx-1"])));
    assert!(!f.two_people);
    // The challenge: SHA-256 of the tag's bytes then the hash's 32 bytes (src/lib/challengeDomain.ts).
    let mut tagged = b"purser/approve/v1".to_vec();
    tagged.extend_from_slice(&[7u8; 32]);
    assert_eq!(approval_challenge(&[7u8; 32]), sha256(&[&tagged]));
}
