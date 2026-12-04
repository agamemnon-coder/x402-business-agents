//! The post-quantum leg: ML-DSA-87 (FIPS 204) from libcrux, as RFC 9964 puts it in COSE (alg -50, kty AKP): the
//! private key is the 32-byte seed (expanded only for the moment of a signature), the signature is pure ML-DSA over
//! the WebAuthn message with the **empty** context string (RFC 9964 section 5), so Purser's verifier
//! (src/passkey/mlDsa.ts, @noble/post-quantum) and any other RFC 9964 relying party check it unchanged.
//!
//! This runs in the MCU's secure world. libcrux's portable code is formally verified for functional correctness
//! (field arithmetic, NTT, serialization), **not** masked against power or EM side channels: the product needs a
//! masked implementation or ML-DSA inside the secure element (docs/02-architecture.md, section "Side channels").

use libcrux_ml_dsa::ml_dsa_87;
pub use libcrux_ml_dsa::ml_dsa_87::{MLDSA87Signature, MLDSA87VerificationKey};
pub use libcrux_ml_dsa::{SigningError, VerificationError};

use crate::approval::Message;

/// COSE algorithm of ML-DSA-87 (RFC 9964).
pub const COSE_ALG_ML_DSA_87: i32 = -50;
/// FIPS 204 sizes of ML-DSA-87: public key and signature, in bytes.
pub const PUBLIC_KEY_LEN: usize = 2592;
/// FIPS 204 size of an ML-DSA-87 signature, in bytes.
pub const SIGNATURE_LEN: usize = 4627;

/// The public key of a credential's 32-byte seed (FIPS 204 ML-DSA.KeyGen_internal with ξ = seed).
pub fn public_key(seed: [u8; 32]) -> MLDSA87VerificationKey {
    ml_dsa_87::generate_key_pair(seed).verification_key
}

/// Signs one approval message with the credential's seed. `rnd` is 32 fresh bytes from the TRNG (FIPS 204's hedged
/// signing); the expanded secret key lives on the stack for this call only.
pub fn sign(seed: [u8; 32], message: &Message, rnd: [u8; 32]) -> Result<MLDSA87Signature, SigningError> {
    let pair = ml_dsa_87::generate_key_pair(seed);
    ml_dsa_87::sign(&pair.signing_key, message, b"", rnd)
}

/// Verifies, as a relying party would (used by the device's self-test after a firmware update).
pub fn verify(pk: &MLDSA87VerificationKey, message: &Message, sig: &MLDSA87Signature) -> Result<(), VerificationError> {
    ml_dsa_87::verify(pk, message, b"", sig)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signs_the_approval_message_as_rfc_9964_says() {
        let seed = [0x42; 32]; // a test seed, never a device key
        let mut message = [0u8; 69];
        message[32] = crate::approval::FLAGS_UP_UV;
        let pk = public_key(seed);
        let sig = sign(seed, &message, [0x17; 32]).unwrap();
        assert_eq!((pk.as_slice().len(), sig.as_slice().len()), (PUBLIC_KEY_LEN, SIGNATURE_LEN));
        assert!(verify(&pk, &message, &sig).is_ok());
        // One bit of the message changed: refused.
        message[68] ^= 1;
        assert!(verify(&pk, &message, &sig).is_err());
        // A signature under a non-empty context is not what RFC 9964 signs: it does not verify with the empty one.
        message[68] ^= 1;
        let pair = ml_dsa_87::generate_key_pair(seed);
        let ctx = ml_dsa_87::sign(&pair.signing_key, &message, b"purser", [0x17; 32]).unwrap();
        assert!(verify(&pk, &message, &ctx).is_err());

        // Cross-check with another implementation: PURSER_KEY_VECTOR_OUT=<file> writes the vector, and
        // hardware/purser-key/firmware/cross-check.mjs verifies it with @noble/post-quantum (Purser's verifier).
        if let Ok(path) = std::env::var("PURSER_KEY_VECTOR_OUT") {
            let hex = |b: &[u8]| b.iter().map(|x| std::format!("{x:02x}")).collect::<std::string::String>();
            let json = std::format!(
                "{{\"alg\":\"ML-DSA-87\",\"context\":\"\",\"public_key\":\"{}\",\"message\":\"{}\",\"signature\":\"{}\"}}\n",
                hex(pk.as_slice()), hex(&message), hex(sig.as_slice())
            );
            std::fs::write(path, json).unwrap();
        }
    }
}
