//! The bytes a WebAuthn authenticator writes (W3C WebAuthn Level 3 section 6.1, CTAP 2.2 section 6), as Purser's
//! server reads them (src/passkey/webauthn.ts, src/passkey/mlDsa.ts, pq-authenticator/src/core/webauthn.ts):
//!
//! ```text
//! authenticatorData = rpIdHash (32) ‖ flags (1) ‖ signCount (4, big-endian)
//!                     [‖ aaguid (16) ‖ credentialIdLength (2) ‖ credentialId ‖ COSE key]   (AT, at creation)
//!                     [‖ {"purser-uv": "pin", "purser-pair": h'32 bytes'}]                    (ED)
//! signed message    = authenticatorData ‖ SHA-256(clientDataJSON)
//! ```
//!
//! COSE keys: ES256 as EC2 (RFC 9053: kty 2, alg -7, crv 1, x, y); ML-DSA as AKP (RFC 9964: kty 7, alg -49 or -50,
//! pub), never a private part.

use sha2::{Digest, Sha256};

use crate::cbor::{CborError, Writer};

/// User present.
pub const FLAG_UP: u8 = 0x01;
/// User verified.
pub const FLAG_UV: u8 = 0x04;
/// Attested credential data included.
pub const FLAG_AT: u8 = 0x40;
/// Extension data included.
pub const FLAG_ED: u8 = 0x80;
/// The authenticator extension that says, in the signed bytes, how the user was verified (src/passkey/pqLegGuard.ts).
pub const UV_EXTENSION: &str = "purser-uv";
/// The authenticator extension that binds the two legs of one approval: in each leg's signed bytes, the pair hash of
/// both legs (`approval::pair_sha256`: the client data hash, both credential ids, both counters), so neither leg can
/// be used with any other leg than the one it was made with (src/passkey/purserKeyPair.ts checks it).
pub const PAIR_EXTENSION: &str = "purser-pair";

/// COSE algorithm: ECDSA P-256 with SHA-256.
pub const ES256: i32 = -7;
/// COSE algorithm: ML-DSA-65 (RFC 9964).
pub const ML_DSA_65: i32 = -49;
/// COSE algorithm: ML-DSA-87 (RFC 9964).
pub const ML_DSA_87: i32 = -50;

/// RFC 9881 SubjectPublicKeyInfo heads (the NIST OID, no parameters, the BIT STRING) of ML-DSA-65 and -87: what
/// Purser hashes to name a leg (src/passkey/ledger.ts spkiSha256OfCose, pq-authenticator ML_DSA.spkiHead).
const SPKI_HEAD_65: [u8; 22] = [
    0x30, 0x82, 0x07, 0xb2, 0x30, 0x0b, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12, 0x03, 0x82,
    0x07, 0xa1, 0x00,
];
const SPKI_HEAD_87: [u8; 22] = [
    0x30, 0x82, 0x0a, 0x32, 0x30, 0x0b, 0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x13, 0x03, 0x82,
    0x0a, 0x21, 0x00,
];
/// The P-256 SubjectPublicKeyInfo head (id-ecPublicKey, prime256v1, uncompressed point follows).
const SPKI_HEAD_P256: [u8; 27] = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08, 0x2a, 0x86, 0x48, 0xce,
    0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00, 0x04,
];

/// The largest ML-DSA public key (ML-DSA-87), in bytes.
pub const MAX_ML_DSA_PUBLIC_KEY: usize = 2592;
/// The largest ML-DSA signature (ML-DSA-87), in bytes.
pub const MAX_ML_DSA_SIGNATURE: usize = 4627;

/// FIPS 204 public key size of an ML-DSA algorithm, or None.
pub const fn ml_dsa_public_key_len(alg: i32) -> Option<usize> {
    match alg {
        ML_DSA_65 => Some(1952),
        ML_DSA_87 => Some(2592),
        _ => None,
    }
}

/// FIPS 204 signature size of an ML-DSA algorithm, or None.
pub const fn ml_dsa_signature_len(alg: i32) -> Option<usize> {
    match alg {
        ML_DSA_65 => Some(3309),
        ML_DSA_87 => Some(4627),
        _ => None,
    }
}

/// The algorithm's name, as the screen and the server's console write it.
pub const fn alg_name(alg: i32) -> &'static str {
    match alg {
        ES256 => "ES256",
        ML_DSA_65 => "ML-DSA-65",
        ML_DSA_87 => "ML-DSA-87",
        _ => "?",
    }
}

/// SHA-256 of a public key's SubjectPublicKeyInfo DER: ML-DSA (RFC 9881) or P-256 (`pk` = x ‖ y).
pub fn spki_sha256(alg: i32, pk: &[u8]) -> Option<[u8; 32]> {
    let head: &[u8] = match (alg, pk.len()) {
        (ML_DSA_65, 1952) => &SPKI_HEAD_65,
        (ML_DSA_87, 2592) => &SPKI_HEAD_87,
        (ES256, 64) => &SPKI_HEAD_P256,
        _ => return None,
    };
    let mut h = Sha256::new();
    h.update(head);
    h.update(pk);
    Some(h.finalize().into())
}

/// Writes a COSE public key: EC2 for ES256 (`pk` = x ‖ y, 64 bytes) or AKP for ML-DSA.
pub fn cose_key(w: &mut Writer<'_>, alg: i32, pk: &[u8]) -> Result<(), CborError> {
    match alg {
        ES256 if pk.len() == 64 => {
            // Canonical CTAP2 order: 1, 3, -1, -2, -3.
            w.map(5).int(1).int(2).int(3).int(-7).int(-1).int(1).int(-2).bytes(&pk[..32]).int(-3).bytes(&pk[32..]);
        }
        ML_DSA_65 | ML_DSA_87 if Some(pk.len()) == ml_dsa_public_key_len(alg) => {
            w.map(3).int(1).int(7).int(3).int(i64::from(alg)).int(-1).bytes(pk);
        }
        _ => return Err(CborError::Type),
    }
    Ok(())
}

/// What a credential being made adds to authenticatorData.
pub struct Attested<'a> {
    /// The authenticator model's AAGUID.
    pub aaguid: &'a [u8; 16],
    /// The new credential's id.
    pub credential_id: &'a [u8],
    /// Its algorithm.
    pub alg: i32,
    /// Its public key (x ‖ y for ES256).
    pub public_key: &'a [u8],
}

/// Writes authenticatorData. `uv_method`: the purser-uv extension's value, when the user was verified; `pair`: the
/// purser-pair extension's value, for a leg of a two-leg approval.
pub fn authenticator_data(
    w: &mut Writer<'_>,
    rp_id_hash: &[u8; 32],
    up: bool,
    uv_method: Option<&str>,
    pair: Option<&[u8; 32]>,
    sign_count: u32,
    attested: Option<&Attested<'_>>,
) -> Result<(), CborError> {
    let mut flags = 0;
    if up {
        flags |= FLAG_UP;
    }
    if uv_method.is_some() {
        flags |= FLAG_UV;
    }
    if uv_method.is_some() || pair.is_some() {
        flags |= FLAG_ED;
    }
    if attested.is_some() {
        flags |= FLAG_AT;
    }
    w.raw(rp_id_hash).raw(&[flags]).raw(&sign_count.to_be_bytes());
    if let Some(a) = attested {
        let id_len = u16::try_from(a.credential_id.len()).map_err(|_| CborError::Full)?;
        w.raw(a.aaguid).raw(&id_len.to_be_bytes()).raw(a.credential_id);
        cose_key(w, a.alg, a.public_key)?;
    }
    // CTAP2 canonical order: the shorter key first ("purser-uv" before "purser-pair").
    let n = usize::from(uv_method.is_some()) + usize::from(pair.is_some());
    if n > 0 {
        w.map(n);
    }
    if let Some(m) = uv_method {
        w.text(UV_EXTENSION).text(m);
    }
    if let Some(p) = pair {
        w.text(PAIR_EXTENSION).bytes(p);
    }
    Ok(())
}

/// The longest authenticatorData of an assertion: 37 bytes, the purser-uv extension (a value of at most 16 bytes)
/// and the purser-pair extension.
pub const MAX_ASSERTION_AUTH_DATA: usize = 37 + 1 + 1 + UV_EXTENSION.len() + 1 + 16 + 1 + PAIR_EXTENSION.len() + 2 + 32;

/// An assertion's authenticatorData and the message it signs, without an allocator.
#[derive(Clone)]
pub struct AssertionMessage {
    buf: [u8; MAX_ASSERTION_AUTH_DATA + 32],
    auth_len: usize,
}

impl AssertionMessage {
    /// authenticatorData (rpIdHash, flags, signCount, extensions) ‖ the client data hash.
    pub fn new(
        rp_id_hash: &[u8; 32],
        uv_method: Option<&str>,
        sign_count: u32,
        client_data_hash: &[u8; 32],
    ) -> Result<Self, CborError> {
        Self::paired(rp_id_hash, uv_method, None, sign_count, client_data_hash)
    }

    /// [`AssertionMessage::new`], with the purser-pair extension when `pair` is given (a leg of a two-leg approval).
    pub fn paired(
        rp_id_hash: &[u8; 32],
        uv_method: Option<&str>,
        pair: Option<&[u8; 32]>,
        sign_count: u32,
        client_data_hash: &[u8; 32],
    ) -> Result<Self, CborError> {
        if uv_method.is_some_and(|m| m.len() > 16) {
            return Err(CborError::Full);
        }
        let mut buf = [0u8; MAX_ASSERTION_AUTH_DATA + 32];
        let mut w = Writer::new(&mut buf);
        authenticator_data(&mut w, rp_id_hash, true, uv_method, pair, sign_count, None)?;
        w.raw(client_data_hash);
        let total = w.finish()?;
        Ok(AssertionMessage { buf, auth_len: total - 32 })
    }

    /// authenticatorData.
    pub fn authenticator_data(&self) -> &[u8] {
        &self.buf[..self.auth_len]
    }

    /// What is signed: authenticatorData ‖ SHA-256(clientDataJSON).
    pub fn message(&self) -> &[u8] {
        &self.buf[..self.auth_len + 32]
    }

    /// The signature counter in it.
    pub fn sign_count(&self) -> u32 {
        u32::from_be_bytes([self.buf[33], self.buf[34], self.buf[35], self.buf[36]])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_the_assertion_bytes_purser_reads() {
        let rp = [7u8; 32];
        let cdh = [9u8; 32];
        let m = AssertionMessage::new(&rp, Some("pin"), 41, &cdh).unwrap();
        let ad = m.authenticator_data();
        assert_eq!(&ad[..32], &rp);
        assert_eq!(ad[32], FLAG_UP | FLAG_UV | FLAG_ED);
        assert_eq!(m.sign_count(), 41);
        // {"purser-uv": "pin"}
        assert_eq!(&ad[37..], b"\xa1\x69purser-uv\x63pin");
        assert_eq!(&m.message()[ad.len()..], &cdh);
        let up_only = AssertionMessage::new(&rp, None, 1, &cdh).unwrap();
        assert_eq!((up_only.authenticator_data().len(), up_only.authenticator_data()[32]), (37, FLAG_UP));
        // {"purser-uv": "pin", "purser-pair": h'..'}: the shorter key first (CTAP2 canonical CBOR).
        let pair = [0x5au8; 32];
        let p = AssertionMessage::paired(&rp, Some("pin"), Some(&pair), 42, &cdh).unwrap();
        let ad = p.authenticator_data();
        assert_eq!(ad[32], FLAG_UP | FLAG_UV | FLAG_ED);
        assert_eq!(&ad[37..52], b"\xa2\x69purser-uv\x63pin");
        assert_eq!(&ad[52..66], b"\x6bpurser-pair\x58\x20");
        assert_eq!(&ad[66..], &pair);
        assert_eq!((p.sign_count(), &p.message()[ad.len()..]), (42, &cdh[..]));
        // The longest value of purser-uv still fits beside the pair.
        let long = AssertionMessage::paired(&rp, Some("secure-enclave12"), Some(&pair), 1, &cdh).unwrap();
        assert_eq!(long.authenticator_data().len(), MAX_ASSERTION_AUTH_DATA);
        assert!(AssertionMessage::paired(&rp, Some("secure-enclave123"), Some(&pair), 1, &cdh).is_err());
    }

    #[test]
    fn writes_cose_keys() {
        let mut buf = [0u8; 2700];
        let mut w = Writer::new(&mut buf);
        cose_key(&mut w, ML_DSA_87, &[0u8; 2592]).unwrap();
        let n = w.finish().unwrap();
        assert_eq!(&buf[..9], &[0xa3, 0x01, 0x07, 0x03, 0x38, 0x31, 0x20, 0x59, 0x0a]);
        assert_eq!(n, 9 + 1 + 2592);
        let mut w = Writer::new(&mut buf);
        assert_eq!(cose_key(&mut w, ML_DSA_87, &[0u8; 1952]), Err(CborError::Type), "a -65 key is not a -87 key");
        assert!(spki_sha256(ML_DSA_65, &[0u8; 1952]).is_some());
        assert!(spki_sha256(ML_DSA_65, &[0u8; 2592]).is_none());
    }
}
