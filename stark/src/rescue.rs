// Rescue Prime (Rp64_256, "Rescue-XLIX": 12 elements of the 64-bit Goldilocks field, rate 8, capacity 4, 7 rounds), the
// algebraic hash the AIR evaluates in its trace. The permutation itself is winter-crypto's (pinned at 0.13.1); here are
// the sponge and two-to-one constructions Purser's statement uses, each with its own domain tag in capacity[0], and the
// round as a polynomial constraint.
//
// One round of winter-crypto's Rp64_256::apply_round is
//     s' = MDS·inv_sbox(MDS·s^7 + ARK1) + ARK2
// so, with w = INV_MDS·(s' − ARK2) = INV_MDS·s' − INV_MDS·ARK2, a pair of rows (s, s') is one round exactly when
//     w_i^7 = (MDS·s^7)_i + ARK1_i   for every i,
// because x ↦ x^7 is a bijection of this field (gcd(7, p − 1) = 1). Degree 7 on both sides.

use alloc::vec::Vec;
use winter_crypto::hashers::Rp64_256;
use winter_math::{fields::f64::BaseElement as Felt, FieldElement};

pub const WIDTH: usize = 12;
pub const ROUNDS: usize = 7;
/// Rows per permutation in the trace: the input and the state after each of the 7 rounds.
pub const CYCLE: usize = 8;

pub type State = [Felt; WIDTH];
pub type Digest = [Felt; 4];

/// The permutation, as winter-crypto computes it.
pub fn permute(s: &mut State) {
    Rp64_256::apply_permutation(s);
}

/// One round, as winter-crypto computes it.
pub fn round(s: &mut State, r: usize) {
    Rp64_256::apply_round(s, r);
}

/// The digest of a state: its elements 4..8 (winter-crypto's DIGEST_RANGE).
pub fn digest(s: &State) -> Digest {
    [s[4], s[5], s[6], s[7]]
}

/// ARK1 of round r (row r of a cycle), zero on the cycle's last row.
pub fn ark1(r: usize) -> State {
    if r < ROUNDS { Rp64_256::ARK1[r] } else { [Felt::ZERO; WIDTH] }
}

/// INV_MDS·ARK2 of round r (row r of a cycle), zero on the cycle's last row.
pub fn ark2_inv(r: usize) -> State {
    if r >= ROUNDS {
        return [Felt::ZERO; WIDTH];
    }
    let mut out = [Felt::ZERO; WIDTH];
    for (i, o) in out.iter_mut().enumerate() {
        for j in 0..WIDTH {
            *o += Rp64_256::INV_MDS[i][j] * Rp64_256::ARK2[r][j];
        }
    }
    out
}

/// The round constraint over any extension of the field: result[i] = (INV_MDS·next − ark2_inv)_i^7 − (MDS·cur^7)_i − ark1_i.
pub fn round_constraint<E: FieldElement + From<Felt>>(cur: &[E], next: &[E], ark1: &[E], ark2_inv: &[E], result: &mut [E]) {
    let mut cube7 = [E::ZERO; WIDTH];
    for (c, &x) in cube7.iter_mut().zip(cur.iter()) {
        let x2 = x.square();
        let x4 = x2.square();
        *c = x4 * x2 * x;
    }
    for i in 0..WIDTH {
        let mut u = E::ZERO;
        let mut w = E::ZERO;
        for j in 0..WIDTH {
            u += E::from(Rp64_256::MDS[i][j]) * cube7[j];
            w += E::from(Rp64_256::INV_MDS[i][j]) * next[j];
        }
        let w = w - ark2_inv[i];
        let w2 = w.square();
        let w4 = w2.square();
        result[i] = w4 * w2 * w - u - ark1[i];
    }
}

// DOMAIN TAGS (capacity[0] of each construction's first state): "purser" in ASCII, then the construction's number.
pub const TAG_TERMS: u64 = 0x7075_7273_6572_0001;
pub const TAG_POLICY: u64 = 0x7075_7273_6572_0002;
pub const TAG_LEAF: u64 = 0x7075_7273_6572_0003;
pub const TAG_MERGE: u64 = 0x7075_7273_6572_0004;
pub const TAG_BYTES: u64 = 0x7075_7273_6572_0005;

/// A string's digest: capacity [TAG_BYTES, byte length, 0, 0], the bytes 7 to an element (little-endian), absorbed 8
/// elements to a permutation by addition (at least one permutation). Injective in the bytes up to collisions of the
/// sponge: the length is in the capacity, and 7 bytes always fit an element below p.
pub fn bytes_digest(bytes: &[u8]) -> Digest {
    let mut s: State = [Felt::ZERO; WIDTH];
    s[0] = Felt::new(TAG_BYTES);
    s[1] = Felt::new(bytes.len() as u64);
    let elems: Vec<Felt> = bytes
        .chunks(7)
        .map(|c| {
            let mut v = 0u64;
            for (k, b) in c.iter().enumerate() {
                v |= (*b as u64) << (8 * k);
            }
            Felt::new(v)
        })
        .collect();
    if elems.is_empty() {
        permute(&mut s);
    }
    for chunk in elems.chunks(8) {
        for (k, e) in chunk.iter().enumerate() {
            s[4 + k] += *e;
        }
        permute(&mut s);
    }
    digest(&s)
}

/// A Merkle leaf: one permutation of [TAG_LEAF, 0, 0, 0, payee digest, 0, 0, 0, 0].
pub fn leaf(payee: &Digest) -> Digest {
    let mut s: State = [Felt::ZERO; WIDTH];
    s[0] = Felt::new(TAG_LEAF);
    s[4..8].copy_from_slice(payee);
    permute(&mut s);
    digest(&s)
}

/// A Merkle node: one permutation of [TAG_MERGE, 0, 0, 0, left, right].
pub fn merge(l: &Digest, r: &Digest) -> Digest {
    let mut s: State = [Felt::ZERO; WIDTH];
    s[0] = Felt::new(TAG_MERGE);
    s[4..8].copy_from_slice(l);
    s[8..12].copy_from_slice(r);
    permute(&mut s);
    digest(&s)
}
