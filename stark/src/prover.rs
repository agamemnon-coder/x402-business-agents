// The prover: from a payment record (crate::statement::PaymentRecord) to the trace of crate::air::PaymentAir and a
// Winterfell proof. It refuses (no proof) whenever the statement is false: terms that do not hash to terms_sha256, a
// payee outside the allowlist, a currency the policy does not name, or an amount above the limit without the CFO's
// signature. The AIR is what makes a false statement unprovable; these refusals only spare a doomed proof.
//
// Masking: rows 256..511 are filled with uniformly random field elements from the OS (std's RandomState is not used):
// they are exempt from every transition constraint and hide the trace polynomials' values at the points a proof opens.

use alloc::{format, string::String, vec::Vec};
use std::io::Read;

use winter_air::{AuxRandElements, PartitionOptions, ProofOptions, TraceInfo};
use winter_crypto::{hashers::Sha3_256, DefaultRandomCoin, MerkleTree};
use winter_math::{fields::f64::BaseElement as Felt, FieldElement, StarkField};
use winter_prover::{
    matrix::ColMatrix, CompositionPoly, CompositionPolyTrace, ConstraintCompositionCoefficients,
    DefaultConstraintCommitment, DefaultConstraintEvaluator, DefaultTraceLde, Prover, StarkDomain,
    Trace, TracePolyTable, TraceTable,
};

use crate::air::*;
use crate::rescue::{self, State, CYCLE, TAG_LEAF, TAG_MERGE, WIDTH};
use crate::statement::*;

pub type Hash = Sha3_256<Felt>;

/// The proof options, pinned in crate::verify::OPTIONS: the verifier accepts exactly these.
pub fn options() -> ProofOptions {
    crate::verify::OPTIONS
}

/// Uniform field elements from the OS: 8 bytes each, rejecting the 2^32 − 1 values at or above p.
pub struct OsRandom {
    f: std::fs::File,
}
impl OsRandom {
    pub fn new() -> Result<Self, Refusal> {
        std::fs::File::open("/dev/urandom").map(|f| Self { f }).map_err(|e| Refusal(format!("no OS randomness: {e}")))
    }
    pub fn felt(&mut self) -> Felt {
        loop {
            let mut b = [0u8; 8];
            self.f.read_exact(&mut b).expect("reading /dev/urandom");
            let v = u64::from_le_bytes(b);
            if v < Felt::MODULUS {
                return Felt::new(v);
            }
        }
    }
    pub fn hex32(&mut self) -> String {
        let mut b = [0u8; 32];
        self.f.read_exact(&mut b).expect("reading /dev/urandom");
        to_hex(&b)
    }
}

/// What a trace is built from (crate::prover::witness checks it; witness_unchecked does not, for the refusal tests).
pub struct Witness {
    pub public: PublicStatement,
    pub inputs: PublicInputs,
    pub fields: TermsFields,
    pub terms_salt: [Felt; 4],
    pub policy: PolicyValues,
    pub payee_index: Option<usize>,
    pub within: bool,
}

/// Reads a record, checks the statement, and returns what the trace needs.
pub fn witness(rec: &PaymentRecord) -> Result<Witness, Refusal> {
    let w = witness_unchecked(rec)?;
    // The honest prover's checks: each is also a constraint of the AIR.
    if w.payee_index.is_none() {
        return Err(Refusal(String::from("(c) the payee is not in the committed allowlist: no proof")));
    }
    if !w.policy.currencies.contains(&Felt::new(w.fields.currency)) {
        return Err(Refusal(String::from("(d) the payment's currency is not one the committed policy names: no proof")));
    }
    if !w.within && !rec_tier(rec) {
        return Err(Refusal(String::from("(b) the amount is not within the committed limit, and the CFO did not sign: no proof")));
    }
    Ok(w)
}

fn rec_tier(rec: &PaymentRecord) -> bool {
    rec.approval == "passkey"
}

/// What the trace needs, without the honest prover's checks: for the refusal tests (a dishonest prover), where the
/// AIR alone must refuse. Record errors (a hash that does not match, an unreadable field) are still refused.
pub fn witness_unchecked(rec: &PaymentRecord) -> Result<Witness, Refusal> {
    if rec.format != RECORD_FORMAT {
        return Err(Refusal(format!("not a {RECORD_FORMAT} record")));
    }
    let tier = match rec.approval.as_str() {
        "passkey" => true,
        "policy" => false,
        _ => return Err(Refusal(String::from("approval is \"passkey\" (the CFO signed) or \"policy\" (within the limit)"))),
    };
    let fields = terms_fields(&rec.canonical, &rec.terms_sha256)?;
    let terms_salt = salt_elements(&rec.terms_salt)?;
    let policy = policy_values(&rec.policy)?;
    let tenant = rescue::bytes_digest(rec.tenant.as_bytes());
    let public = PublicStatement {
        tenant: rec.tenant.clone(),
        policy_version: rec.policy.version,
        policy_commitment: digest_hex(&policy_sponge(&tenant, &policy).1),
        terms_sha256: rec.terms_sha256.clone(),
        terms_commitment: digest_hex(&terms_commitment(&fields, &terms_salt)),
        cfo_signed: tier,
        checkpoint: rec.checkpoint.clone(),
    };
    let inputs = public.inputs()?;
    let within = policy.limit_currency != 0 && fields.currency == policy.limit_currency && fields.amount_cents <= policy.limit_cents;
    Ok(Witness { payee_index: policy.tree.position(&fields.payee), public, inputs, fields, terms_salt, policy, within })
}

/// The trace. `payee_index` None (a forged payee) takes leaf 0's path; the AIR must then refuse.
pub fn build_trace(w: &Witness, rng: &mut OsRandom) -> TraceTable<Felt> {
    let mut cols: Vec<Vec<Felt>> = (0..TRACE_WIDTH).map(|_| alloc::vec![Felt::ZERO; TRACE_LEN]).collect();
    let mut set = |col: usize, row: usize, v: Felt| cols[col][row] = v;

    // The permutations' inputs, cycle by cycle.
    let (terms_states, _, _) = terms_sponge(&w.fields, &w.terms_salt);
    let (policy_states, _) = policy_sponge(&w.inputs.tenant, &w.policy);
    let payee = rescue::bytes_digest(w.fields.payee.as_bytes());
    let (sib, right) = w.policy.tree.path(w.payee_index.unwrap_or(0));
    let mut inputs: Vec<State> = Vec::with_capacity(NUM_CYCLES);
    inputs.extend_from_slice(&terms_states);
    inputs.extend_from_slice(&policy_states);
    let mut leaf_in: State = [Felt::ZERO; WIDTH];
    leaf_in[0] = Felt::new(TAG_LEAF);
    leaf_in[4..8].copy_from_slice(&payee);
    inputs.push(leaf_in);

    let mut row = 0;
    let run = |s0: State, set: &mut dyn FnMut(usize, usize, Felt), row: &mut usize| -> State {
        let mut s = s0;
        for k in 0..CYCLE {
            for (i, v) in s.iter().enumerate() {
                set(S + i, *row + k, *v);
            }
            if k < rescue::ROUNDS {
                rescue::round(&mut s, k);
            }
        }
        *row += CYCLE;
        s
    };
    let mut out = [Felt::ZERO; WIDTH];
    for s0 in inputs {
        out = run(s0, &mut set, &mut row);
    }
    // c7..c22: the Merkle path.
    for k in 0..TREE_DEPTH {
        let d = rescue::digest(&out);
        let boundary = row - 1; // the last row of the cycle just run
        for j in 0..4 {
            set(SIB + j, boundary, sib[k][j]);
        }
        set(BIT, boundary, if right[k] { Felt::ONE } else { Felt::ZERO });
        let mut s: State = [Felt::ZERO; WIDTH];
        s[0] = Felt::new(TAG_MERGE);
        let (l, r) = if right[k] { (sib[k], d) } else { (d, sib[k]) };
        s[4..8].copy_from_slice(&l);
        s[8..12].copy_from_slice(&r);
        out = run(s, &mut set, &mut row);
    }
    debug_assert_eq!(row, ROW_ROOT + 1);
    // c23..c31: padding permutations of the zero state.
    while row < ACTIVE_ROWS {
        run([Felt::ZERO; WIDTH], &mut set, &mut row);
    }

    // The registers.
    let root = w.policy.tree.root();
    let regs: Vec<(usize, Felt)> = [
        (AMT, Felt::new(w.fields.amount_cents)),
        (CCY, Felt::new(w.fields.currency)),
        (PAY, payee[0]),
        (PAY + 1, payee[1]),
        (PAY + 2, payee[2]),
        (PAY + 3, payee[3]),
        (LIM, Felt::new(w.policy.limit_cents)),
        (LCCY, Felt::new(w.policy.limit_currency)),
        (CA, w.policy.currencies[0]),
        (CA + 1, w.policy.currencies[1]),
        (CA + 2, w.policy.currencies[2]),
        (CA + 3, w.policy.currencies[3]),
        (ROOT, root[0]),
        (ROOT + 1, root[1]),
        (ROOT + 2, root[2]),
        (ROOT + 3, root[3]),
        (WITHIN, if w.within { Felt::ONE } else { Felt::ZERO }),
        (TIER, w.inputs.tier),
        (CINV, Felt::new(w.fields.currency).inv()),
    ]
    .to_vec();
    for (col, v) in regs {
        for r in 0..ACTIVE_ROWS {
            set(col, r, v);
        }
    }
    // The range decompositions: bit i (rows 0..39) is bit 39 − i of the value; RA accumulates them.
    let d1 = if w.within { w.policy.limit_cents.wrapping_sub(w.fields.amount_cents) } else { 0 };
    let d2 = w.fields.amount_cents;
    let (mut a1, mut a2) = (0u64, 0u64);
    for r in 0..ACTIVE_ROWS {
        set(RA1, r, Felt::new(a1));
        set(RA2, r, Felt::new(a2));
        if r < ROW_RANGE {
            let b1 = (d1 >> (RANGE_BITS - 1 - r)) & 1;
            let b2 = (d2 >> (RANGE_BITS - 1 - r)) & 1;
            set(RB1, r, Felt::new(b1));
            set(RB2, r, Felt::new(b2));
            a1 = 2 * a1 + b1;
            a2 = 2 * a2 + b2;
        }
    }
    // The masking rows.
    for c in cols.iter_mut() {
        for v in c.iter_mut().skip(ACTIVE_ROWS) {
            *v = rng.felt();
        }
    }
    TraceTable::init(cols)
}

pub struct PaymentProver {
    options: ProofOptions,
    public: PublicInputs,
}

impl Prover for PaymentProver {
    type BaseField = Felt;
    type Air = PaymentAir;
    type Trace = TraceTable<Felt>;
    type HashFn = Hash;
    type VC = MerkleTree<Hash>;
    type RandomCoin = DefaultRandomCoin<Hash>;
    type TraceLde<E: FieldElement<BaseField = Felt>> = DefaultTraceLde<E, Hash, Self::VC>;
    type ConstraintCommitment<E: FieldElement<BaseField = Felt>> = DefaultConstraintCommitment<E, Hash, Self::VC>;
    type ConstraintEvaluator<'a, E: FieldElement<BaseField = Felt>> = DefaultConstraintEvaluator<'a, PaymentAir, E>;

    fn get_pub_inputs(&self, _trace: &Self::Trace) -> PublicInputs {
        self.public.clone()
    }
    fn options(&self) -> &ProofOptions {
        &self.options
    }
    fn new_trace_lde<E: FieldElement<BaseField = Felt>>(
        &self,
        trace_info: &TraceInfo,
        main_trace: &ColMatrix<Felt>,
        domain: &StarkDomain<Felt>,
        partition_option: PartitionOptions,
    ) -> (Self::TraceLde<E>, TracePolyTable<E>) {
        DefaultTraceLde::new(trace_info, main_trace, domain, partition_option)
    }
    fn build_constraint_commitment<E: FieldElement<BaseField = Felt>>(
        &self,
        composition_poly_trace: CompositionPolyTrace<E>,
        num_constraint_composition_columns: usize,
        domain: &StarkDomain<Felt>,
        partition_options: PartitionOptions,
    ) -> (Self::ConstraintCommitment<E>, CompositionPoly<E>) {
        DefaultConstraintCommitment::new(composition_poly_trace, num_constraint_composition_columns, domain, partition_options)
    }
    fn new_evaluator<'a, E: FieldElement<BaseField = Felt>>(
        &self,
        air: &'a PaymentAir,
        aux_rand_elements: Option<AuxRandElements<E>>,
        composition_coefficients: ConstraintCompositionCoefficients<E>,
    ) -> Self::ConstraintEvaluator<'a, E> {
        DefaultConstraintEvaluator::new(air, aux_rand_elements, composition_coefficients)
    }
}

/// Proves a witness' trace and returns the proof file.
pub fn prove_witness(w: &Witness, rng: &mut OsRandom) -> Result<ProofFile, Refusal> {
    let trace = build_trace(w, rng);
    debug_assert_eq!(trace.length(), TRACE_LEN);
    let prover = PaymentProver { options: options(), public: w.inputs.clone() };
    let proof = prover.prove(trace).map_err(|e| Refusal(format!("the prover failed: {e}")))?;
    Ok(ProofFile { format: String::from(PROOF_FORMAT), air: String::from(AIR_NAME), public: w.public.clone(), proof: b64u_encode(&proof.to_bytes()) })
}

/// A record to a proof file, refusing a false statement.
pub fn prove(rec: &PaymentRecord) -> Result<ProofFile, Refusal> {
    let w = witness(rec)?;
    prove_witness(&w, &mut OsRandom::new()?)
}
