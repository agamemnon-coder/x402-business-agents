//! The post-quantum leg: ML-DSA-65 or ML-DSA-87 (FIPS 204) from libcrux, as RFC 9964 puts it in COSE (alg -49 or
//! -50, kty AKP): the private key is the 32-byte seed, expanded only for the moment of a signature and wiped after;
//! the signature is pure ML-DSA over the WebAuthn message with the **empty** context string (RFC 9964 section 5), so
//! Purser's verifier (src/passkey/mlDsa.ts, @noble/post-quantum) and any other RFC 9964 relying party check it.
//!
//! ML-DSA-87 needs the feature `ml-dsa-87` (on in the emulator); without it, -50 is refused as an unknown
//! algorithm and its code is not linked (the Solo 2 runner: flash and RAM, targets/solo2/README.md).
//!
//! On the product this runs in the MCU's secure world. libcrux's portable code is formally verified for functional
//! correctness (field arithmetic, NTT, serialization), **not** masked against power or EM side channels: the product
//! needs a masked implementation or ML-DSA inside the secure element (docs/02-architecture.md, "Side channels").

use libcrux_ml_dsa::{ml_dsa_65, ml_dsa_87};
use zeroize::Zeroize;

use crate::webauthn::ML_DSA_65;
#[cfg(feature = "ml-dsa-87")]
use crate::webauthn::ML_DSA_87;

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
#[inline(never)] // its stack is its own, never stacked in a caller's frame (targets/solo2/README.md)
pub fn public_key(alg: i32, mut seed: [u8; 32], out: &mut [u8; MAX_PUBLIC_KEY]) -> Result<usize, MlDsaError> {
    let n = match alg {
        ML_DSA_65 => {
            let mut pair = ml_dsa_65::generate_key_pair(seed);
            let vk = pair.verification_key.as_slice();
            out[..vk.len()].copy_from_slice(vk);
            pair.signing_key.as_mut_slice().zeroize();
            vk.len()
        }
        #[cfg(feature = "ml-dsa-87")]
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
#[inline(never)] // its stack is its own, never stacked in a caller's frame (targets/solo2/README.md)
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
        #[cfg(feature = "ml-dsa-87")]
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

/// The largest expanded ML-DSA signing key (ML-DSA-87), in bytes.
pub const MAX_SIGNING_KEY: usize = 4896;

/// Room for one expanded key pair, outside the stack: a device keeps one in a `static` (or in its Trussed backend's
/// context), so [`sign_with`] puts neither the 4,032-byte (ML-DSA-65) or 4,896-byte (-87) expanded signing key nor
/// the public key nor the returned signature on the stack. It holds the expanded secret only during [`sign_with`],
/// which wipes it before it returns.
pub struct Scratch {
    // libcrux's ML-DSA-87 `sign_mut` takes its key type, -65's a byte array: one ML-DSA-87-sized key serves both.
    sk: ml_dsa_87::MLDSA87SigningKey,
    vk: [u8; MAX_PUBLIC_KEY],
    vk_len: usize,
}

impl Scratch {
    /// An empty scratch.
    pub const fn new() -> Self {
        Scratch { sk: ml_dsa_87::MLDSA87SigningKey::zero(), vk: [0; MAX_PUBLIC_KEY], vk_len: 0 }
    }

    /// The public key of the last [`sign_with`] (a public value: what the signature is verified against).
    pub fn public_key(&self) -> &[u8] {
        &self.vk[..self.vk_len]
    }
}

impl Default for Scratch {
    fn default() -> Self {
        Self::new()
    }
}

/// [`sign`] with libcrux's portable `_mut` variants (the code [`sign`] runs without the `simd` features): the
/// expanded key pair goes into `scratch` and the signature straight into `out`, so on a device with little RAM only
/// libcrux's own working set is on the stack. Afterwards the scratch holds the public key ([`Scratch::public_key`],
/// for the verify before the signature leaves) and no secret: the expanded signing key and the seed copy are wiped
/// whatever the outcome. Same signature as [`sign`] for the same inputs.
#[inline(never)] // its stack is its own, never stacked in a caller's frame (targets/solo2/README.md)
pub fn sign_with(
    alg: i32,
    mut seed: [u8; 32],
    message: &[u8],
    rnd: [u8; 32],
    scratch: &mut Scratch,
    out: &mut [u8; MAX_SIGNATURE],
) -> Result<usize, MlDsaError> {
    scratch.vk_len = 0;
    // libcrux's `sign_mut` writes the hint as a sparse encoding over the buffer it is given (its own `sign` passes a
    // fresh zeroed one): the previous signature's bytes left in `out` would corrupt this one.
    out.fill(0);
    let r = sign_into(alg, &seed, message, rnd, scratch, out);
    scratch.sk.as_mut_slice().zeroize();
    seed.zeroize();
    r
}

fn sign_into(
    alg: i32,
    seed: &[u8; 32],
    message: &[u8],
    rnd: [u8; 32],
    scratch: &mut Scratch,
    out: &mut [u8; MAX_SIGNATURE],
) -> Result<usize, MlDsaError> {
    match alg {
        ML_DSA_65 => {
            let sk: &mut [u8; 4032] =
                (&mut scratch.sk.as_mut_slice()[..4032]).try_into().map_err(|_| MlDsaError::Alg)?;
            let vk: &mut [u8; 1952] = (&mut scratch.vk[..1952]).try_into().map_err(|_| MlDsaError::Alg)?;
            ml_dsa_65::portable::generate_key_pair_mut(*seed, sk, vk);
            let sig: &mut [u8; 3309] = (&mut out[..3309]).try_into().map_err(|_| MlDsaError::Alg)?;
            ml_dsa_65::portable::sign_mut(sk, message, b"", rnd, sig).map_err(|_| MlDsaError::Signing)?;
            scratch.vk_len = 1952;
            Ok(3309)
        }
        #[cfg(feature = "ml-dsa-87")]
        ML_DSA_87 => {
            let vk: &mut [u8; 2592] = (&mut scratch.vk[..]).try_into().map_err(|_| MlDsaError::Alg)?;
            ml_dsa_87::portable::generate_key_pair_mut(*seed, scratch.sk.as_ref_mut(), vk);
            let sig: &mut [u8; 4627] = (&mut out[..4627]).try_into().map_err(|_| MlDsaError::Alg)?;
            ml_dsa_87::portable::sign_mut(&scratch.sk, message, b"", rnd, sig).map_err(|_| MlDsaError::Signing)?;
            scratch.vk_len = 2592;
            Ok(4627)
        }
        _ => Err(MlDsaError::Alg),
    }
}

/// Verifies, as a relying party would (the device's self-test, and the tests).
#[inline(never)] // its stack is its own, never stacked in a caller's frame (targets/solo2/README.md)
pub fn verify(alg: i32, pk: &[u8], message: &[u8], sig: &[u8]) -> Result<(), MlDsaError> {
    match alg {
        ML_DSA_65 => {
            let pk = ml_dsa_65::MLDSA65VerificationKey::new(pk.try_into().map_err(|_| MlDsaError::Verify)?);
            let sig = ml_dsa_65::MLDSA65Signature::new(sig.try_into().map_err(|_| MlDsaError::Verify)?);
            ml_dsa_65::verify(&pk, message, b"", &sig).map_err(|_| MlDsaError::Verify)
        }
        #[cfg(feature = "ml-dsa-87")]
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
    use crate::webauthn::ML_DSA_87;

    /// The algorithms this build signs with, and their public key and signature lengths.
    const ALGS: &[(i32, usize, usize)] = &[
        (ML_DSA_65, 1952, 3309),
        #[cfg(feature = "ml-dsa-87")]
        (ML_DSA_87, 2592, 4627),
    ];

    #[test]
    fn signs_the_approval_message_as_rfc_9964_says() {
        for &(alg, pk_len, sig_len) in ALGS {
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

    #[test]
    fn the_low_stack_path_signs_the_same_bytes_and_keeps_no_secret() {
        let mut scratch = std::boxed::Box::new(Scratch::new());
        for &(alg, pk_len, sig_len) in ALGS {
            let seed = [0x42; 32]; // a test seed, never a device key
            let message = [0x5a; 84];
            // `b` starts dirty, as a backend's output buffer does after the last signature or public key.
            let (mut a, mut b) = ([0u8; MAX_SIGNATURE], [0xA5u8; MAX_SIGNATURE]);
            assert_eq!(sign(alg, seed, &message, [0x17; 32], &mut a).unwrap(), sig_len);
            assert_eq!(sign_with(alg, seed, &message, [0x17; 32], &mut scratch, &mut b).unwrap(), sig_len);
            assert_eq!(a[..sig_len], b[..sig_len]);
            // The scratch holds the public key, the one public_key() derives, and no byte of the expanded secret.
            let mut pk = [0u8; MAX_PUBLIC_KEY];
            assert_eq!(public_key(alg, seed, &mut pk).unwrap(), pk_len);
            assert_eq!(scratch.public_key(), &pk[..pk_len]);
            assert!(scratch.sk.as_slice().iter().all(|&x| x == 0));
            assert!(verify(alg, scratch.public_key(), &message, &b[..sig_len]).is_ok());
            // One bit changed: refused.
            b[9] ^= 1;
            assert_eq!(verify(alg, scratch.public_key(), &message, &b[..sig_len]), Err(MlDsaError::Verify));
        }
        // An unknown algorithm signs nothing and leaves no public key.
        let mut out = [0u8; MAX_SIGNATURE];
        assert_eq!(sign_with(-7, [1; 32], b"m", [0; 32], &mut scratch, &mut out), Err(MlDsaError::Alg));
        assert!(scratch.public_key().is_empty());
    }

    #[cfg(not(feature = "ml-dsa-87"))]
    #[test]
    fn without_the_feature_ml_dsa_87_signs_nothing() {
        let (mut pk, mut sig) = ([0u8; MAX_PUBLIC_KEY], [0u8; MAX_SIGNATURE]);
        assert_eq!(public_key(ML_DSA_87, [1; 32], &mut pk), Err(MlDsaError::Alg));
        assert_eq!(sign(ML_DSA_87, [1; 32], b"m", [0; 32], &mut sig), Err(MlDsaError::Alg));
        let mut scratch = std::boxed::Box::new(Scratch::new());
        assert_eq!(sign_with(ML_DSA_87, [1; 32], b"m", [0; 32], &mut scratch, &mut sig), Err(MlDsaError::Alg));
        assert!(sig.iter().all(|&b| b == 0) && scratch.public_key().is_empty());
        assert_eq!(verify(ML_DSA_87, &[0; 2592], b"m", &[0; 4627]), Err(MlDsaError::Alg));
    }
}
