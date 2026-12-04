// The AIR (algebraic intermediate representation) of Purser's per-payment statement, docs/security/stark-proofs.md.
//
// The trace is 512 rows by 40 columns. Rows 0..255 are the computation; rows 256..511 are uniformly random (the
// prover's masking, since Winterfell 0.13.1 has no zero-knowledge mode) and are exempt from every transition constraint
// (num_transition_exemptions = 257: the transitions out of rows 255..511 are not checked).
//
// Rows 0..255 are 32 cycles of 8 rows; each cycle is one Rescue permutation (columns S0..S11): row 8c is its input and
// rows 8c+1..8c+7 the state after each round. Between cycles (the transition out of row 8c+7) the AIR says what the next
// permutation's input is:
//   c0..c2   the terms commitment: [TAG_TERMS,0,0,0, terms_sha256 limbs] then absorbs amount, currency, payee digest and
//            the salt; its digest (row 23) is the public terms commitment.
//   c3..c5   the policy commitment: [TAG_POLICY,0,0,0, tenant digest, version, limit, limit currency, currency 1] then
//            currencies 2..4, the allowlist root and the salt; its digest (row 47) is the public policy commitment.
//   c6       the payee's leaf: [TAG_LEAF,0,0,0, payee digest, 0,0,0,0].
//   c7..c22  the Merkle path, 16 levels: [TAG_MERGE,0,0,0, left, right], the running node on the side BIT says; the last
//            digest (row 183) must be the root the policy commitment absorbed.
//   c23..c31 padding permutations, unconstrained between cycles.
// The registers (AMT .. CINV) hold one value on every row 0..255; the policy checks are on them:
//   (b) WITHIN·(CCY − LCCY) = 0, WITHIN·(LIM − AMT) is 40 bits, and (1 − WITHIN)·(1 − TIER) = 0, TIER the public bit;
//   (c) the payee digest the terms commitment absorbed is the one whose leaf the Merkle path opens to the root;
//   (d) (CCY − CA0)(CCY − CA1)(CCY − CA2)(CCY − CA3) = 0 and CCY·CINV = 1 (the currency is never the empty slot 0);
//   AMT is 40 bits.
// Two bit columns with accumulators (RB/RA) decompose the 40-bit values over rows 0..39; row 40 compares.

use alloc::{vec, vec::Vec};
use winter_air::{Air, AirContext, Assertion, EvaluationFrame, ProofOptions, TraceInfo, TransitionConstraintDegree};
use winter_math::{fields::f64::BaseElement as Felt, FieldElement};

use crate::rescue::{self, CYCLE, TAG_LEAF, TAG_MERGE, TAG_POLICY, TAG_TERMS, WIDTH};
use crate::statement::{PublicInputs, RANGE_BITS, TREE_DEPTH};

// Columns.
pub const S: usize = 0; // S0..S11: the Rescue state
pub const SIB: usize = 12; // 4: a Merkle sibling
pub const BIT: usize = 16; // the Merkle direction (1: the running node is the right child)
pub const AMT: usize = 17;
pub const CCY: usize = 18;
pub const PAY: usize = 19; // 4: the payee's digest
pub const LIM: usize = 23;
pub const LCCY: usize = 24;
pub const CA: usize = 25; // 4: the allowed currencies
pub const ROOT: usize = 29; // 4
pub const WITHIN: usize = 33;
pub const TIER: usize = 34;
pub const CINV: usize = 35;
pub const RB1: usize = 36;
pub const RA1: usize = 37;
pub const RB2: usize = 38;
pub const RA2: usize = 39;
pub const TRACE_WIDTH: usize = 40;
pub const REGISTERS: core::ops::Range<usize> = AMT..CINV + 1;

pub const TRACE_LEN: usize = 512;
pub const ACTIVE_ROWS: usize = 256;
pub const EXEMPTIONS: usize = TRACE_LEN - ACTIVE_ROWS + 1;

// Rows.
pub const ROW_TERMS_OUT: usize = 23;
pub const ROW_POLICY_IN: usize = 24;
pub const ROW_POLICY_OUT: usize = 47;
pub const ROW_LEAF_IN: usize = 48;
pub const FIRST_MERGE: usize = 55; // the transition out of row 55 starts level 1
pub const ROW_ROOT: usize = 8 * (7 + TREE_DEPTH) - 1; // 183
pub const ROW_RANGE: usize = RANGE_BITS; // 40
pub const NUM_CYCLES: usize = ACTIVE_ROWS / CYCLE;

// Periodic columns (order).
const P_ROUND: usize = 0;
const P_ARK1: usize = 1;
const P_ARK2: usize = P_ARK1 + WIDTH;
const P_CONT: usize = P_ARK2 + WIDTH; // rows 7, 15, 31, 39: the sponge's capacity carries over
const P_A0: usize = P_CONT + 1; // row 7: absorb amount, currency, payee
const P_A1: usize = P_A0 + 1; // row 15: absorb zeros in slots 2..7
const P_P0: usize = P_A1 + 1; // row 23: the policy's private first-block slots
const P_P1: usize = P_P0 + 1; // row 31: absorb currencies 2..4 and the root
const P_P2: usize = P_P1 + 1; // row 39: absorb zeros in slots 3..7
const P_L: usize = P_P2 + 1; // row 47: the leaf's input is the payee digest
const P_M: usize = P_L + 1; // rows 55, 63, .., 175: Merkle levels
const P_R: usize = P_M + 1; // row 183: the root
const P_G: usize = P_R + 1; // rows 0..39: the range accumulators run
const P_H: usize = P_G + 1; // row 40: the range accumulators are compared

pub const NUM_CONSTRAINTS: usize = 95;

pub struct PaymentAir {
    context: AirContext<Felt>,
    pub_inputs: PublicInputs,
}

fn one_at(rows: &[usize]) -> Vec<Felt> {
    let mut v = vec![Felt::ZERO; ACTIVE_ROWS];
    for &r in rows {
        v[r] = Felt::ONE;
    }
    v
}

pub fn merge_rows() -> Vec<usize> {
    (0..TREE_DEPTH).map(|k| FIRST_MERGE + CYCLE * k).collect()
}

impl Air for PaymentAir {
    type BaseField = Felt;
    type PublicInputs = PublicInputs;

    fn new(trace_info: TraceInfo, pub_inputs: PublicInputs, options: ProofOptions) -> Self {
        // A proof of another shape is no proof of this statement: the verifier checks both before it gets here
        // (crate::verify), so these hold for every proof that reaches the AIR.
        assert_eq!(trace_info.width(), TRACE_WIDTH);
        assert_eq!(trace_info.length(), TRACE_LEN);
        let round = TransitionConstraintDegree::with_cycles(7, vec![CYCLE]);
        let sel1 = || TransitionConstraintDegree::with_cycles(1, vec![ACTIVE_ROWS]);
        let sel2 = || TransitionConstraintDegree::with_cycles(2, vec![ACTIVE_ROWS]);
        let mut d = Vec::with_capacity(NUM_CONSTRAINTS);
        d.extend((0..WIDTH).map(|_| round.clone())); // 0..12 rounds
        d.extend((0..4).map(|_| sel1())); // 12..16 capacity carries
        d.extend((0..6).map(|_| sel1())); // 16..22 absorb A0
        d.extend((0..6).map(|_| sel1())); // 22..28 absorb A1 zeros
        d.extend((0..3).map(|_| sel1())); // 28..31 P0
        d.extend((0..7).map(|_| sel1())); // 31..38 P1
        d.extend((0..5).map(|_| sel1())); // 38..43 P2 zeros
        d.extend((0..4).map(|_| sel1())); // 43..47 leaf input
        d.push(sel2()); // 47 BIT boolean on merge rows
        d.extend((0..4).map(|_| sel1())); // 48..52 merge capacity
        d.extend((0..8).map(|_| sel2())); // 52..60 merge rate
        d.extend((0..4).map(|_| sel1())); // 60..64 root
        d.extend(REGISTERS.map(|_| TransitionConstraintDegree::new(1))); // 64..83 registers constant
        d.push(TransitionConstraintDegree::new(2)); // 83 WITHIN boolean
        d.push(TransitionConstraintDegree::new(2)); // 84 WITHIN·(CCY − LCCY)
        d.push(TransitionConstraintDegree::new(2)); // 85 (1 − WITHIN)(1 − TIER)
        d.push(TransitionConstraintDegree::new(2)); // 86 TIER boolean
        d.push(TransitionConstraintDegree::new(4)); // 87 currency allowed
        d.push(TransitionConstraintDegree::new(2)); // 88 CCY·CINV = 1
        d.push(TransitionConstraintDegree::new(2)); // 89 RB1 boolean
        d.push(TransitionConstraintDegree::new(2)); // 90 RB2 boolean
        d.push(sel1()); // 91 RA1 accumulates
        d.push(sel1()); // 92 RA2 accumulates
        d.push(sel2()); // 93 RA1 = WITHIN·(LIM − AMT)
        d.push(sel1()); // 94 RA2 = AMT
        debug_assert_eq!(d.len(), NUM_CONSTRAINTS);
        let context = AirContext::new(trace_info, d, 40, options).set_num_transition_exemptions(EXEMPTIONS);
        Self { context, pub_inputs }
    }

    fn context(&self) -> &AirContext<Felt> {
        &self.context
    }

    fn evaluate_transition<E: FieldElement<BaseField = Felt>>(&self, frame: &EvaluationFrame<E>, periodic: &[E], r: &mut [E]) {
        let c = frame.current();
        let n = frame.next();
        let one = E::ONE;
        let two = E::from(2u32);

        // 0..12: one Rescue round on rows 0..6 of each cycle.
        let mut round = [E::ZERO; WIDTH];
        rescue::round_constraint(&c[S..S + WIDTH], &n[S..S + WIDTH], &periodic[P_ARK1..P_ARK1 + WIDTH], &periodic[P_ARK2..P_ARK2 + WIDTH], &mut round);
        for i in 0..WIDTH {
            r[i] = periodic[P_ROUND] * round[i];
        }
        // 12..16: the sponge's capacity carries over (rows 7, 15, 31, 39).
        for j in 0..4 {
            r[12 + j] = periodic[P_CONT] * (n[S + j] - c[S + j]);
        }
        // 16..22: row 7 absorbs [AMT, CCY, PAY0..3] into rate slots 0..5 (slots 6, 7: the salt, free).
        let a0 = [c[AMT], c[CCY], c[PAY], c[PAY + 1], c[PAY + 2], c[PAY + 3]];
        for j in 0..6 {
            r[16 + j] = periodic[P_A0] * (n[S + 4 + j] - c[S + 4 + j] - a0[j]);
        }
        // 22..28: row 15 absorbs zeros into slots 2..7 (slots 0, 1: the salt, free).
        for j in 0..6 {
            r[22 + j] = periodic[P_A1] * (n[S + 6 + j] - c[S + 6 + j]);
        }
        // 28..31: the policy's first input (row 24): slots 5, 6, 7 are LIM, LCCY, CA0 (the rest asserted public).
        r[28] = periodic[P_P0] * (n[S + 9] - c[LIM]);
        r[29] = periodic[P_P0] * (n[S + 10] - c[LCCY]);
        r[30] = periodic[P_P0] * (n[S + 11] - c[CA]);
        // 31..38: row 31 absorbs [CA1, CA2, CA3, ROOT0..3] into slots 0..6 (slot 7: the salt, free).
        let p1 = [c[CA + 1], c[CA + 2], c[CA + 3], c[ROOT], c[ROOT + 1], c[ROOT + 2], c[ROOT + 3]];
        for j in 0..7 {
            r[31 + j] = periodic[P_P1] * (n[S + 4 + j] - c[S + 4 + j] - p1[j]);
        }
        // 38..43: row 39 absorbs zeros into slots 3..7 (slots 0..2: the salt, free).
        for j in 0..5 {
            r[38 + j] = periodic[P_P2] * (n[S + 7 + j] - c[S + 7 + j]);
        }
        // 43..47: the leaf's input (row 48) carries the payee digest the terms commitment absorbed.
        for j in 0..4 {
            r[43 + j] = periodic[P_L] * (n[S + 4 + j] - c[PAY + j]);
        }
        // 47..60: a Merkle level: [TAG_MERGE,0,0,0, left, right] with the running node on BIT's side.
        let bit = c[BIT];
        r[47] = periodic[P_M] * bit * (bit - one);
        let tag = [E::from(Felt::new(TAG_MERGE)), E::ZERO, E::ZERO, E::ZERO];
        for j in 0..4 {
            r[48 + j] = periodic[P_M] * (n[S + j] - tag[j]);
        }
        for j in 0..4 {
            let d = c[S + 4 + j];
            let s = c[SIB + j];
            r[52 + j] = periodic[P_M] * (n[S + 4 + j] - (d + bit * (s - d)));
            r[56 + j] = periodic[P_M] * (n[S + 8 + j] - (s + bit * (d - s)));
        }
        // 60..64: the path ends at the root the policy commitment absorbed.
        for j in 0..4 {
            r[60 + j] = periodic[P_R] * (c[S + 4 + j] - c[ROOT + j]);
        }
        // 64..83: the registers hold one value on every row.
        for (k, col) in REGISTERS.enumerate() {
            r[64 + k] = n[col] - c[col];
        }
        // 83..89: the policy checks.
        let w = c[WITHIN];
        r[83] = w * (w - one);
        r[84] = w * (c[CCY] - c[LCCY]);
        r[85] = (one - w) * (one - c[TIER]);
        r[86] = c[TIER] * (c[TIER] - one);
        r[87] = (c[CCY] - c[CA]) * (c[CCY] - c[CA + 1]) * (c[CCY] - c[CA + 2]) * (c[CCY] - c[CA + 3]);
        r[88] = c[CCY] * c[CINV] - one;
        // 89..95: two 40-bit decompositions over rows 0..39, compared on row 40.
        r[89] = c[RB1] * (c[RB1] - one);
        r[90] = c[RB2] * (c[RB2] - one);
        let g = periodic[P_G];
        r[91] = n[RA1] - (g * (two * c[RA1] + c[RB1]) + (one - g) * c[RA1]);
        r[92] = n[RA2] - (g * (two * c[RA2] + c[RB2]) + (one - g) * c[RA2]);
        r[93] = periodic[P_H] * (c[RA1] - w * (c[LIM] - c[AMT]));
        r[94] = periodic[P_H] * (c[RA2] - c[AMT]);
    }

    fn get_assertions(&self) -> Vec<Assertion<Felt>> {
        let p = &self.pub_inputs;
        let mut a = Vec::with_capacity(40);
        // Row 0: the terms sponge starts from terms_sha256; the accumulators from zero; the tier is the public bit.
        a.push(Assertion::single(S, 0, Felt::new(TAG_TERMS)));
        for j in 1..4 {
            a.push(Assertion::single(S + j, 0, Felt::ZERO));
        }
        for j in 0..8 {
            a.push(Assertion::single(S + 4 + j, 0, p.terms_sha256[j]));
        }
        a.push(Assertion::single(RA1, 0, Felt::ZERO));
        a.push(Assertion::single(RA2, 0, Felt::ZERO));
        a.push(Assertion::single(TIER, 0, p.tier));
        // Row 23: the terms commitment.
        for j in 0..4 {
            a.push(Assertion::single(S + 4 + j, ROW_TERMS_OUT, p.terms_commitment[j]));
        }
        // Row 24: the policy sponge starts from the tenant and the version.
        a.push(Assertion::single(S, ROW_POLICY_IN, Felt::new(TAG_POLICY)));
        for j in 1..4 {
            a.push(Assertion::single(S + j, ROW_POLICY_IN, Felt::ZERO));
        }
        for j in 0..4 {
            a.push(Assertion::single(S + 4 + j, ROW_POLICY_IN, p.tenant[j]));
        }
        a.push(Assertion::single(S + 8, ROW_POLICY_IN, p.version));
        // Row 47: the policy commitment.
        for j in 0..4 {
            a.push(Assertion::single(S + 4 + j, ROW_POLICY_OUT, p.policy_commitment[j]));
        }
        // Row 48: the leaf's tag and zero padding.
        a.push(Assertion::single(S, ROW_LEAF_IN, Felt::new(TAG_LEAF)));
        for j in 1..4 {
            a.push(Assertion::single(S + j, ROW_LEAF_IN, Felt::ZERO));
        }
        for j in 8..12 {
            a.push(Assertion::single(S + j, ROW_LEAF_IN, Felt::ZERO));
        }
        a
    }

    fn get_periodic_column_values(&self) -> Vec<Vec<Felt>> {
        let mut cols = Vec::with_capacity(P_H + 1);
        cols.push((0..CYCLE).map(|k| if k < rescue::ROUNDS { Felt::ONE } else { Felt::ZERO }).collect());
        for i in 0..WIDTH {
            cols.push((0..CYCLE).map(|k| rescue::ark1(k)[i]).collect());
        }
        for i in 0..WIDTH {
            cols.push((0..CYCLE).map(|k| rescue::ark2_inv(k)[i]).collect());
        }
        cols.push(one_at(&[7, 15, 31, 39]));
        cols.push(one_at(&[7]));
        cols.push(one_at(&[15]));
        cols.push(one_at(&[23]));
        cols.push(one_at(&[31]));
        cols.push(one_at(&[39]));
        cols.push(one_at(&[47]));
        cols.push(one_at(&merge_rows()));
        cols.push(one_at(&[ROW_ROOT]));
        cols.push(one_at(&(0..ROW_RANGE).collect::<Vec<_>>()));
        cols.push(one_at(&[ROW_RANGE]));
        cols
    }
}
