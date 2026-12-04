//! Kani proof harnesses (bounded model checking, `cargo kani`). Each harness states one property of `decide_facts`
//! for EVERY input within the bounds below: every status, kind, method, hash, time, policy, key, log entry, signature,
//! co-signature and ledger row a `kani::any()` can take, with up to `N` of each kind of row.
//!
//! The approval challenge is an arbitrary 32-byte value here (`decide` passes SHA-256("purser/approve/v1" || sha)), so
//! the proofs hold whatever hash function computes it; the terms' facts are arbitrary too (the text reader is tested,
//! not model-checked: see docs/security/verified-core.md).
//!
//! Each property has a mutation (a cargo feature `mut_*` that removes its control); with it, the harness must fail.
use crate::*;

/// Rows of each kind. Signatures, log entries, co-signatures, ledger rows and tiers are fixed-length arrays of
/// ARBITRARY rows: a case with fewer rows is the same as one whose extra rows are irrelevant (a signature by a key the
/// approval does not name, a revocation of another key, a co-signature of a notary outside every tier, a cancelled
/// payout row, a tier above every amount), so it is covered. The passkeys table and the approval's keys have a
/// symbolic length (0 to 2), since their emptiness matters (a typed prefix; an approval naming no key).
const N: usize = 2;

struct World {
    sigs: [StoredSig; N],
    keys: [KeyRow; N],
    entries: [LogEntry; N],
    cooled: [KeyId; 1],
    cosigs: [CosigRow; N],
    ledger: [PayoutRow; N],
    appr_keys: [KeyId; 2],
    tiers: [NotaryTier; 2],
    n_keys: usize,
    n_appr: usize,
    n_tiers: usize,
}

fn world() -> World {
    let (n_keys, n_appr, n_tiers): (usize, usize, usize) = (kani::any(), kani::any(), kani::any());
    kani::assume(n_keys <= N && n_appr <= 2 && n_tiers <= 2);
    World {
        sigs: kani::any(),
        keys: kani::any(),
        entries: kani::any(),
        cooled: kani::any(),
        cosigs: kani::any(),
        ledger: kani::any(),
        appr_keys: kani::any(),
        tiers: kani::any(),
        n_keys,
        n_appr,
        n_tiers,
    }
}

fn input<'a>(w: &'a World) -> Input<'a> {
    let approval = if kani::any() {
        Some(ApprovalRow {
            approved: kani::any(),
            approved_sha256: kani::any(),
            method: kani::any(),
            approved_at_ms: kani::any(),
            people_named: kani::any(),
            keys: &w.appr_keys[..w.n_appr],
            within: kani::any(),
        })
    } else {
        None
    };
    let notary = if kani::any() {
        Some(NotaryPolicy { currency: kani::any(), tiers: &w.tiers[..w.n_tiers], stands: kani::any() })
    } else {
        None
    };
    Input {
        status: kani::any(),
        resuming: kani::any(),
        column_sha256: kani::any(),
        column_expires_at_ms: kani::any(),
        approval,
        sigs: &w.sigs,
        keys: &w.keys[..w.n_keys],
        log: KeyLog { on: kani::any(), consistent: kani::any(), entries: &w.entries, cooled: &w.cooled },
        cosigs: &w.cosigs,
        payee: kani::any(),
        bill: kani::any(),
        ledger: &w.ledger,
        clock: kani::any(),
        audit_chain_intact: kani::any(),
        checkpoint_ok: kani::any(),
        policy: Policy {
            secure_time_required: kani::any(),
            cancel_window_ms: kani::any(),
            four_eyes: kani::any(),
            pq_leg_required: kani::any(),
            notary,
            small_amount_cents: kani::any(),
        },
    }
}

/// A stored signature of every leg `k` must show over `challenge`, by a sealed key row of `k`.
fn signed_by(i: &Input, k: KeyId, challenge: &Hash) -> bool {
    i.keys.iter().any(|r| r.id == k && r.sealed) && i.sigs.iter().any(|s| s.key == k && s.leg == Leg::Es256 && eq32(&s.message, challenge))
}

/// Property 1: never Ok when the stored terms' SHA-256 differs from the hash column or the hash the approval names.
#[kani::proof]
#[kani::unwind(4)]
fn ok_only_when_the_signed_hash_is_the_terms_hash() {
    let w = world();
    let i = input(&w);
    let f: TermsFacts = kani::any();
    let ch: Hash = kani::any();
    if decide_facts(&i, &f, &ch).is_ok() {
        let a = i.approval.unwrap();
        assert!(a.approved);
        assert!(eq32(&f.sha256, &i.column_sha256));
        assert!(eq32(&f.sha256, &a.approved_sha256));
    }
}

/// Property 2: never Ok to begin without the CFO's passkey signature over exactly these terms, unless code approved an
/// amount within the limit to pay alone (in the limit's currency, a kind paid alone, with its record over these terms),
/// or a typed prefix approved it while no passkey had ever been enrolled.
#[kani::proof]
#[kani::unwind(4)]
fn begin_needs_the_cfo_signature_above_the_limit() {
    let w = world();
    let i = input(&w);
    let f: TermsFacts = kani::any();
    let ch: Hash = kani::any();
    if let Ok(go) = decide_facts(&i, &f, &ch) {
        if go.mode == Mode::Begin {
            let a = i.approval.unwrap();
            match a.method {
                Method::Passkey => assert!(a.keys.iter().any(|&k| signed_by(&i, k, &ch))),
                Method::Policy => {
                    let r = a.within.unwrap();
                    let l = r.limit.unwrap();
                    assert!(f.kind.alone() && !f.two_people && eq32(&r.terms_sha256, &f.sha256) && r.limit_signed);
                    assert!(f.currency == Some(l.currency));
                    assert!(matches!(f.amount_cents, Some(c) if c <= l.cents ));
                }
                Method::TypedPrefix => assert!(i.keys.is_empty()),
            }
        }
    }
}

/// Property 3: never Ok for a revoked key. A passkey approval whose keys are all revoked (row not ACTIVE, or a
/// revocation in the key log) never begins from APPROVED; and whenever the guard lets a run send, a key behind the
/// approval is ACTIVE, unrevoked in the log, sealed, and signed exactly these terms.
#[kani::proof]
#[kani::unwind(4)]
fn never_ok_for_a_revoked_key() {
    let w = world();
    let i = input(&w);
    let f: TermsFacts = kani::any();
    let ch: Hash = kani::any();
    let v = decide_facts(&i, &f, &ch);
    if let Some(a) = i.approval {
        let revoked = |k: KeyId| {
            !i.keys.iter().any(|r| r.id == k && r.active)
                || (i.log.on && i.log.entries.iter().any(|e| matches!(*e, LogEntry::Revoke { key } if key == k)))
        };
        if a.method == Method::Passkey && a.keys.iter().all(|&k| revoked(k)) {
            if i.status == Status::Approved {
                assert!(v.is_err());
            }
            if let Ok(go) = v {
                assert!(!go.may_send);
            }
        }
        if let Ok(go) = v {
            if go.may_send && a.method == Method::Passkey {
                assert!(a.keys.iter().any(|&k| !revoked(k) && signed_by(&i, k, &ch)));
            }
        }
    }
}

/// Property 4: never Ok twice for one bill. After a Begin, with the payout row written SUBMITTING before the bank call:
/// the same proposal never begins again (a restart only resumes it), and no other proposal for the same bill, or under
/// the same request id, is ever let through.
#[kani::proof]
#[kani::unwind(4)]
fn never_ok_twice_for_one_bill() {
    let w = world();
    let i = input(&w);
    let f: TermsFacts = kani::any();
    let ch: Hash = kani::any();
    if let Ok(go) = decide_facts(&i, &f, &ch) {
        kani::assume(go.mode == Mode::Begin && f.kind.pays_bill());
        let a = i.approval.unwrap();
        let row = match submitting_row(&i, &a, &f) {
            Some(r) => r,
            None => return,
        };
        // The same proposal, now EXECUTING with its row on the ledger: not begun again.
        let mut ledger = w.ledger;
        ledger[0] = row;
        let again = Input { status: Status::Executing, ledger: &ledger, ..i };
        match decide_facts(&again, &f, &ch) {
            Ok(g) => assert!(g.mode == Mode::Resume && again.resuming),
            Err(_) => {}
        }
        // Any other proposal of the same bill (or under the same request id), whatever its own rows say.
        let w2 = world();
        let mut i2 = input(&w2);
        let f2: TermsFacts = kani::any();
        let ch2: Hash = kani::any();
        kani::assume(f2.kind.pays_bill() && !eq32(&f2.sha256, &f.sha256));
        kani::assume(eq32(&i2.bill, &i.bill) || (f.request_id.is_some() && f2.request_id.is_some() && eq32(&f2.request_id.unwrap(), &f.request_id.unwrap())));
        let mut ledger2 = w2.ledger;
        ledger2[0] = row;
        i2.ledger = &ledger2;
        assert!(decide_facts(&i2, &f2, &ch2).is_err());
    }
}

/// Property 5: a policy change that only tightens (the emergency stop, a pause, a lower limit) is never refused by the
/// time gates (secure time, the cancel window), the notary quorum, the payee cooling-off, the checkpoint or the audit
/// chain. It can still be refused for what concerns its own approval: its signed expiry, its status, its hash and the
/// CFO's signature.
#[kani::proof]
#[kani::unwind(4)]
fn a_stop_is_never_refused_by_time_or_notary() {
    let w = world();
    let i = input(&w);
    let f: TermsFacts = kani::any();
    let ch: Hash = kani::any();
    kani::assume(f.kind == Kind::PolicyChange && !f.loosens);
    let v = decide_facts(&i, &f, &ch);
    assert!(v != Err(Refusal::SecureTime));
    assert!(v != Err(Refusal::CancelWindow));
    assert!(v != Err(Refusal::Quorum));
    assert!(v != Err(Refusal::Payee));
    assert!(v != Err(Refusal::Unanchored));
    assert!(v != Err(Refusal::LedgerTampered));
    assert!(v != Err(Refusal::OtherPayout));
}

/// Also: only APPROVED or FAILED proposals begin, and only an EXECUTING one a restart is resuming resumes.
#[kani::proof]
#[kani::unwind(4)]
fn only_runnable_statuses_go() {
    let w = world();
    let i = input(&w);
    let f: TermsFacts = kani::any();
    let ch: Hash = kani::any();
    if let Ok(go) = decide_facts(&i, &f, &ch) {
        match go.mode {
            Mode::Begin => assert!(matches!(i.status, Status::Approved | Status::Failed)),
            Mode::Resume => assert!(i.status == Status::Executing && i.resuming),
        }
        assert!(f.kind != Kind::Unsupported);
    }
}

/// Also: an expired approval never begins, whichever of the signed expiry and the column is earlier, on the later of
/// the clock and the verified floor.
#[kani::proof]
#[kani::unwind(4)]
fn expired_never_begins() {
    let w = world();
    let i = input(&w);
    let f: TermsFacts = kani::any();
    let ch: Hash = kani::any();
    if let Ok(go) = decide_facts(&i, &f, &ch) {
        if go.mode == Mode::Begin {
            assert!(f.expires_at_ms > i.clock.now_ms && i.column_expires_at_ms > i.clock.now_ms);
            if let Some(fl) = i.clock.floor_ms {
                assert!(f.expires_at_ms > fl);
            }
        }
    }
}
