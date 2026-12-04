// The verifier: a proof file (crate::statement::ProofFile) against its public statement. What runs in Node and in a
// Worker is this, compiled to WebAssembly (crate::wasm, src/proof/stark.ts). No network, no key, no trusted setup.
//
// Before Winterfell sees the proof, the file must name this AIR, carry exactly the pinned options and have the AIR's
// trace shape (512 rows by 40 columns): a proof of any other shape is refused here, not by an assertion.

use alloc::{format, string::String};
use winter_air::{proof::Proof, BatchingMethod, FieldExtension, ProofOptions};
use winter_crypto::{hashers::Sha3_256, DefaultRandomCoin, MerkleTree};
use winter_math::fields::f64::BaseElement as Felt;
use winter_verifier::AcceptableOptions;

use crate::air::{PaymentAir, TRACE_LEN, TRACE_WIDTH};
use crate::statement::*;

type Hash = Sha3_256<Felt>;

/// The pinned proof options: 64 queries, blowup 16, 20 bits of grinding, the cubic extension of Goldilocks (192 bits),
/// FRI folding 8 and a remainder of degree at most 31. Winterfell reports 128 bits conjectured and 128 bits proven (list
/// decoding regime; 78 in the unique decoding regime) for them on this AIR; SHA3-256's 128-bit collision resistance is
/// the ceiling. The verifier accepts exactly these, nothing weaker.
pub const OPTIONS: ProofOptions = ProofOptions::new(64, 16, 20, FieldExtension::Cubic, 8, 31, BatchingMethod::Linear, BatchingMethod::Linear);

/// A verified proof: the statement it proves, and Winterfell's own security estimates for it.
pub struct Verified {
    pub public: PublicStatement,
    pub conjectured_bits: u32,
    /// Proven security (Winterfell's bound): in the list-decoding regime, and in the unique-decoding regime.
    pub proven_bits: u32,
    pub proven_udr_bits: u32,
    pub proof_bytes: usize,
}

/// Verifies a proof file (JSON). Ok only when the proof verifies for exactly the public statement in the file.
pub fn verify_json(text: &str) -> Result<Verified, Refusal> {
    let f: ProofFile = serde_json::from_str(text).map_err(|e| Refusal(format!("not a {PROOF_FORMAT} file: {e}")))?;
    verify_file(&f)
}

pub fn verify_file(f: &ProofFile) -> Result<Verified, Refusal> {
    if f.format != PROOF_FORMAT || f.air != AIR_NAME {
        return Err(Refusal(format!("not a {PROOF_FORMAT} proof of {AIR_NAME}")));
    }
    let inputs = f.public.inputs()?;
    let bytes = b64u_decode(&f.proof)?;
    let proof = Proof::from_bytes(&bytes).map_err(|e| Refusal(format!("the proof cannot be read: {e}")))?;
    // One spelling per proof: Winterfell's reader ignores bytes after the proof, so the bytes must be exactly what
    // the proof serialises to (a found test: base64url with one more character verified).
    if proof.to_bytes() != bytes {
        return Err(Refusal(String::from("the proof's bytes are not exactly one proof (trailing or non-canonical bytes)")));
    }
    if proof.options() != &OPTIONS {
        return Err(Refusal(String::from("the proof was made with other options than the pinned ones")));
    }
    let ti = proof.trace_info();
    if ti.length() != TRACE_LEN || ti.width() != TRACE_WIDTH || ti.is_multi_segment() {
        return Err(Refusal(format!("the proof's trace is {}×{}, not this AIR's {}×{}", ti.length(), ti.width(), TRACE_LEN, TRACE_WIDTH)));
    }
    let conjectured_bits = proof.conjectured_security::<Hash>().bits();
    let proven = proof.proven_security::<Hash>();
    let (proven_bits, proven_udr_bits) = (proven.ldr_bits(), proven.udr_bits());
    winter_verifier::verify::<PaymentAir, Hash, DefaultRandomCoin<Hash>, MerkleTree<Hash>>(proof, inputs, &AcceptableOptions::OptionSet(alloc::vec![OPTIONS]))
        .map_err(|e| Refusal(format!("the proof does not verify: {e}")))?;
    Ok(Verified { public: f.public.clone(), conjectured_bits, proven_bits, proven_udr_bits, proof_bytes: bytes.len() })
}

/// The terms commitment of canonical terms under a salt (hex), for a verifier that holds the terms (a proof bundle):
/// the same reading of the fields the prover makes.
pub fn terms_commitment_hex(canonical: &str, terms_sha256: &str, salt: &str) -> Result<String, Refusal> {
    let f = terms_fields(canonical, terms_sha256)?;
    Ok(digest_hex(&terms_commitment(&f, &salt_elements(salt)?)))
}
