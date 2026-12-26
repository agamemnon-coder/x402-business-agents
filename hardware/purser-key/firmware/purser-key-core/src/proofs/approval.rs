//! Kani, over the approval as it is compiled into the firmware (../../../kani.sh runs these, within the bounds each names).
use super::*;

fn any_action() -> UserAction {
    UserAction { verified: kani::any(), pressed: kani::any(), ms_after_shown: kani::any() }
}

/// No signature without the button for those terms: for every request the checks let through, every answer of the panel
/// and everything a person can do, a [`Confirmed`] exists exactly when the panel showed it, the person was verified and
/// pressed, and the screen had been up long enough; and what it lets be signed is the request that was drawn.
#[kani::proof]
#[kani::unwind(34)]
fn no_signature_without_the_button() {
    let (signed, rp, cdh): ([u8; 32], [u8; 32], [u8; 32]) = (kani::any(), kani::any(), kani::any());
    kani::assume(signed != cdh);
    let checked = Checked {
        view: View::Binding(Binding {
            rp_id: "a",
            classical_id: Line::new(),
            pq_id: Line::new(),
            pq_alg: kani::any(),
            hash_ends: Line::new(),
        }),
        signed_sha256: signed,
        rp_id_hash: rp,
        client_data_hash: cdh,
    };
    let alg = match checked.view() {
        View::Binding(b) => b.pq_alg,
        View::Payment(_) => unreachable!(),
    };
    let (panel, act): (bool, UserAction) = (kani::any(), any_action());
    let (mut drew, mut drawn) = (0u8, 0i32);
    let out = checked
        .show(|v| {
            drew += 1;
            if let View::Binding(b) = v {
                drawn = b.pq_alg;
            }
            panel
        })
        .and_then(|s| s.confirm(act));
    assert!(drew == 1 && drawn == alg, "the request that was checked is the one that is drawn, once");
    let may = panel && act.verified && act.pressed && act.ms_after_shown >= MIN_READ_MS;
    match out {
        Ok(c) => {
            assert!(may, "nothing is confirmed without the panel, the person and the button");
            assert!(c.client_data_hash == cdh && c.rp_id_hash == rp, "what is signed is what was drawn");
            assert!(matches!(c.view, View::Binding(Binding { pq_alg, .. }) if pq_alg == alg));
        }
        Err(_) => assert!(!may, "a confirmation that is whole is taken"),
    }
}

/// What is drawn is what is signed: a text is taken for the challenge exactly when it is, character for character, the one of
/// the hash the device made from what it draws; one taken for this hash is refused for every other one. Every pair of
/// hashes, every text of up to 44 bytes. (That the text is the browser's own `challenge` is the reader's part, tested.)
#[kani::proof]
#[kani::unwind(46)]
fn only_the_challenge_of_the_drawn_hash() {
    let (drawn, other): ([u8; 32], [u8; 32]) = (kani::any(), kani::any());
    let text: [u8; 44] = kani::any();
    let n: usize = kani::any();
    kani::assume(n <= 44);
    let mut want = [0u8; 43];
    b64url_32(&drawn, &mut want);
    let taken = is_challenge(&text[..n], &drawn);
    assert!(taken == (n == 43 && text[..n] == want[..]), "taken exactly when it is this hash's challenge");
    if taken && drawn != other {
        assert!(!is_challenge(&text[..n], &other), "and never for another hash");
    }
}
