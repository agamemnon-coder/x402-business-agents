//! The post-quantum leg: ML-DSA-65 or ML-DSA-87 (FIPS 204) from libcrux, as RFC 9964 puts it in COSE (alg -49 or
//! -50, kty AKP): the private key is the 32-byte seed, expanded only for the moment of a signature and wiped after;
//! the signature is pure ML-DSA over the WebAuthn message with the **empty** context string (RFC 9964 section 5), so
//! Purser's verifier (src/passkey/mlDsa.ts, @noble/post-quantum) and any other RFC 9964 relying party check it.
//!
//! On the product this runs in the MCU's secure world. libcrux's portable code is formally verified for functional
//! correctness (field arithmetic, NTT, serialization), **not** masked against power or EM side channels: the product
//! needs a masked implementation or ML-DSA inside the secure element (docs/02-architecture.md, "Side channels").

use libcrux_ml_dsa::{ml_dsa_65, ml_dsa_87};
use zeroize::Zeroize;

use crate::webauthn::{ML_DSA_65, ML_DSA_87};

pub use crate::webauthn::{MAX_ML_DSA_PUBLIC_KEY as MAX_PUBLIC_KEY, MAX_ML_DSA_SIGNATURE as MAX_SIGNATURE};

/// Why ML-DSA did not sign or verify.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MlDsaError {
    /// Not -49 or -50.
    Alg,
    /// libcrux refused (the rejection-sampling loop ran out, or the context was too long).
    Signing,
    /// The signature does not verify.
    Verify,
}

/// The public key of a 32-byte seed (FIPS 204 ML-DSA.KeyGen_internal with ξ = seed) into `out`; its length.
pub fn public_key(alg: i32, mut seed: [u8; 32], out: &mut [u8; MAX_PUBLIC_KEY]) -> Result<usize, MlDsaError> {
    let n = match alg {
        ML_DSA_65 => {
            let mut pair = ml_dsa_65::generate_key_pair(seed);
            let vk = pair.verification_key.as_slice();
            out[..vk.len()].copy_from_slice(vk);
            pair.signing_key.as_mut_slice().zeroize();
            vk.len()
        }
        ML_DSA_87 => {
            let mut pair = ml_dsa_87::generate_key_pair(seed);
            let vk = pair.verification_key.as_slice();
            out[..vk.len()].copy_from_slice(vk);
            pair.signing_key.as_mut_slice().zeroize();
            vk.len()
        }
        _ => {
            seed.zeroize();
            return Err(MlDsaError::Alg);
        }
    };
    seed.zeroize();
    Ok(n)
}

/// Signs `message` with the credential's seed into `out`; its length. `rnd` is 32 fresh bytes from the TRNG (FIPS
/// 204 hedged signing). The expanded secret key lives for this call only and is wiped, as is the seed copy.
pub fn sign(
    alg: i32,
    mut seed: [u8; 32],
    message: &[u8],
    rnd: [u8; 32],
    out: &mut [u8; MAX_SIGNATURE],
) -> Result<usize, MlDsaError> {
    let r = match alg {
        ML_DSA_65 => {
            let mut pair = ml_dsa_65::generate_key_pair(seed);
            let s = ml_dsa_65::sign(&pair.signing_key, message, b"", rnd);
            pair.signing_key.as_mut_slice().zeroize();
            s.map(|s| {
                out[..s.as_slice().len()].copy_from_slice(s.as_slice());
                s.as_slice().len()
            })
            .map_err(|_| MlDsaError::Signing)
        }
        ML_DSA_87 => {
            let mut pair = ml_dsa_87::generate_key_pair(seed);
            let s = ml_dsa_87::sign(&pair.signing_key, message, b"", rnd);
            pair.signing_key.as_mut_slice().zeroize();
            s.map(|s| {
                out[..s.as_slice().len()].copy_from_slice(s.as_slice());
                s.as_slice().len()
            })
            .map_err(|_| MlDsaError::Signing)
        }
        _ => Err(MlDsaError::Alg),
    };
    seed.zeroize();
    r
}

/// Verifies, as a relying party would (the device's self-test, and the tests).
pub fn verify(alg: i32, pk: &[u8], message: &[u8], sig: &[u8]) -> Result<(), MlDsaError> {
    match alg {
        ML_DSA_65 => {
            let pk = ml_dsa_65::MLDSA65VerificationKey::new(pk.try_into().map_err(|_| MlDsaError::Verify)?);
            let sig = ml_dsa_65::MLDSA65Signature::new(sig.try_into().map_err(|_| MlDsaError::Verify)?);
            ml_dsa_65::verify(&pk, message, b"", &sig).map_err(|_| MlDsaError::Verify)
        }
        ML_DSA_87 => {
            let pk = ml_dsa_87::MLDSA87VerificationKey::new(pk.try_into().map_err(|_| MlDsaError::Verify)?);
            let sig = ml_dsa_87::MLDSA87Signature::new(sig.try_into().map_err(|_| MlDsaError::Verify)?);
            ml_dsa_87::verify(&pk, message, b"", &sig).map_err(|_| MlDsaError::Verify)
        }
        _ => Err(MlDsaError::Alg),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_the_approval_message_as_rfc_9964_says() {
        for (alg, pk_len, sig_len) in [(ML_DSA_65, 1952, 3309), (ML_DSA_87, 2592, 4627)] {
            let seed = [0x42; 32]; // a test seed, never a device key
            let mut message = [0u8; 84];
            message[32] = crate::approval::FLAGS_APPROVAL;
            let mut pk = [0u8; MAX_PUBLIC_KEY];
            let mut sig = [0u8; MAX_SIGNATURE];
            assert_eq!(public_key(alg, seed, &mut pk).unwrap(), pk_len);
            assert_eq!(sign(alg, seed, &message, [0x17; 32], &mut sig).unwrap(), sig_len);
            assert!(verify(alg, &pk[..pk_len], &message, &sig[..sig_len]).is_ok());
            // One bit of the message changed: refused.
            message[68] ^= 1;
            assert_eq!(verify(alg, &pk[..pk_len], &message, &sig[..sig_len]), Err(MlDsaError::Verify));
            message[68] ^= 1;
            if alg == ML_DSA_87 {
                // A signature under a non-empty context is not what RFC 9964 signs: it does not verify with the empty one.
                let pair = ml_dsa_87::generate_key_pair(seed);
                let ctx = ml_dsa_87::sign(&pair.signing_key, &message, b"purser", [0x17; 32]).unwrap();
                assert!(verify(alg, &pk[..pk_len], &message, ctx.as_slice()).is_err());
                // Cross-check with another implementation: PURSER_KEY_VECTOR_OUT=<file> writes the vector, and
                // hardware/purser-key/firmware/cross-check.mjs verifies it with @noble/post-quantum (Purser's verifier).
                if let Ok(path) = std::env::var("PURSER_KEY_VECTOR_OUT") {
                    let hex = |b: &[u8]| b.iter().map(|x| std::format!("{x:02x}")).collect::<std::string::String>();
                    let json = std::format!(
                        "{{\"alg\":\"ML-DSA-87\",\"context\":\"\",\"public_key\":\"{}\",\"message\":\"{}\",\"signature\":\"{}\"}}\n",
                        hex(&pk[..pk_len]), hex(&message), hex(&sig[..sig_len])
                    );
                    std::fs::write(path, json).unwrap();
                }
            }
        }
        assert_eq!(public_key(-7, [0; 32], &mut [0; MAX_PUBLIC_KEY]), Err(MlDsaError::Alg));
    }
}
