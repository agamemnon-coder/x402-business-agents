//! The seed's seal, in one process over one TPM connection (tpm2-tss's ESAPI through tss-esapi): no tpm2-tools, no
//! shell, no secret in argv or in a file.
//!
//! The sealed object is a keyedhash data object under the owner hierarchy's storage primary (ECC P-256, regenerated
//! from the TPM's owner seed each time, so it exists only inside this TPM). Its attributes are fixedTPM | fixedParent
//! | adminWithPolicy, without userWithAuth (only the policy opens it) and without noDA (a wrong PIN counts against the
//! TPM's dictionary-attack lockout). Its authValue is SHA-256("purser/pq-key-host/auth/v1" || PIN [|| second factor]).
//!
//! The policy (TPM 2.0 Library, Part 3: TPM2_PolicyPCR, TPM2_PolicyAuthorize, TPM2_PolicyAuthValue), computed here
//! in software at creation and replayed by the TPM at unseal:
//!   literal:  PolicyPCR(the current values of e.g. PCR 0, 2, 4, 7, 9) ; PolicyAuthValue
//!   signed:   PolicyPCR(PCR 11) ; PolicyAuthorize(the owner's PCR-signing key) ; PolicyPCR(PCR 7, current) ;
//!             PolicyAuthValue
//! For "signed", the PolicyPCR(11) digest of this boot must be one the owner signed: the JSON systemd-measure sign
//! writes ({"sha256": [{"pcrs": [11], "pkfp": hex, "pol": hex, "sig": base64}]}, systemd src/shared/predict-measure.c),
//! RSASSA-PKCS1-v1_5 with SHA-256 over pol (an empty policyRef). The TPM checks the signature (TPM2_VerifySignature),
//! so no software here decides whether a boot was signed.
//!
//! The unseal runs in a policy session salted to the storage primary, with response encryption: the seed crosses the
//! bus between the TPM and the CPU encrypted, and the PIN never crosses it (PolicyAuthValue is an HMAC).

use crate::webauthn::sha256;
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use std::convert::TryFrom;
use std::str::FromStr;
use tss_esapi::attributes::{ObjectAttributesBuilder, SessionAttributesBuilder};
use tss_esapi::constants::response_code::Tss2ResponseCodeKind;
use tss_esapi::constants::{CapabilityType, PropertyTag, SessionType};
use tss_esapi::handles::{KeyHandle, ObjectHandle};
use tss_esapi::interface_types::algorithm::{HashingAlgorithm, PublicAlgorithm};
use tss_esapi::interface_types::ecc::EccCurve;
use tss_esapi::interface_types::key_bits::RsaKeyBits;
use tss_esapi::interface_types::resource_handles::Hierarchy;
use tss_esapi::interface_types::session_handles::PolicySession;
use tss_esapi::structures::{
    Auth, CapabilityData, Digest, EccPoint, EccScheme, KeyDerivationFunctionScheme, KeyedHashScheme, Nonce, PcrSelectionListBuilder, PcrSlot, Private, Public,
    PublicBuilder, PublicEccParametersBuilder, PublicKeyRsa, PublicKeyedHashParameters, PublicRsaParametersBuilder, RsaExponent, RsaScheme, RsaSignature,
    SensitiveData, Signature, SymmetricDefinition, SymmetricDefinitionObject,
};
use tss_esapi::tcti_ldr::TctiNameConf;
use tss_esapi::traits::{Marshall, UnMarshall};
use tss_esapi::Context;
use zeroize::Zeroizing;

const CC_POLICY_AUTHORIZE: u32 = 0x0000_016A;
const CC_POLICY_AUTH_VALUE: u32 = 0x0000_016B;
const CC_POLICY_PCR: u32 = 0x0000_017F;
const AUTH_TAG: &[u8] = b"purser/pq-key-host/auth/v1";

/// Why an unseal failed, in the words the person is told.
#[derive(Debug)]
pub enum TpmFailure {
    /// The PIN (or the second factor) is wrong; the TPM counted it. `counter` and `max` are the DA lockout state.
    WrongPin { counter: Option<u32>, max: Option<u32> },
    /// The TPM is in dictionary-attack lockout: it refuses every try until its recovery time passes.
    Lockout,
    /// The boot state no longer matches the seal (a PCR changed, or no signed policy covers this boot).
    BootStateChanged(String),
    /// The sealed blobs were not made by this TPM (or were altered).
    NotThisTpm,
    Other(String),
}

impl std::fmt::Display for TpmFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        match self {
            TpmFailure::WrongPin { counter, max } => write!(f, "wrong PIN: the TPM counted it (failed tries {} of {})", counter.map(|c| c.to_string()).unwrap_or("?".into()), max.map(|c| c.to_string()).unwrap_or("?".into())),
            TpmFailure::Lockout => write!(f, "the TPM is in dictionary-attack lockout: wait for its recovery time"),
            TpmFailure::BootStateChanged(w) => write!(f, "the boot state changed: {w}"),
            TpmFailure::NotThisTpm => write!(f, "these sealed blobs were not made by this TPM"),
            TpmFailure::Other(w) => write!(f, "{w}"),
        }
    }
}

fn other<E: std::fmt::Display>(e: E) -> TpmFailure {
    TpmFailure::Other(e.to_string())
}

/// The PCR policy, resolved: for "signed", the owner's RSA public key and the signed policies of this machine.
pub enum Policy {
    Literal { pcrs: Vec<u8> },
    Signed { literal: Vec<u8>, signed: Vec<u8>, key: RsaPub, signatures: Vec<SignedPcrPolicy> },
}

#[derive(Clone)]
pub struct RsaPub {
    pub n: Vec<u8>,
    pub e: u32,
    /// SHA-256 of the key's SubjectPublicKeyInfo DER, as systemd's "pkfp".
    pub fingerprint: [u8; 32],
}

#[derive(Clone, Debug)]
pub struct SignedPcrPolicy {
    pub pcrs: Vec<u8>,
    pub pkfp: Option<[u8; 32]>,
    pub pol: Vec<u8>,
    pub sig: Vec<u8>,
}

/// The "sha256" entries of systemd-measure's signature JSON.
pub fn parse_signature_json(text: &str) -> Result<Vec<SignedPcrPolicy>, String> {
    let v: serde_json::Value = serde_json::from_str(text).map_err(|e| format!("PCR signature JSON: {e}"))?;
    let arr = v.get("sha256").and_then(|a| a.as_array()).ok_or("PCR signature JSON has no sha256 bank")?;
    let mut out = Vec::new();
    for e in arr {
        let pcrs: Vec<u8> = e.get("pcrs").and_then(|p| p.as_array()).ok_or("an entry without pcrs")?.iter().map(|x| x.as_u64().filter(|n| *n < 24).map(|n| n as u8).ok_or("bad PCR")).collect::<Result<_, _>>()?;
        let pol = unhex(e.get("pol").and_then(|p| p.as_str()).ok_or("an entry without pol")?)?;
        let sig = STANDARD.decode(e.get("sig").and_then(|s| s.as_str()).ok_or("an entry without sig")?).map_err(|_| "sig is not base64")?;
        let pkfp = match e.get("pkfp").and_then(|p| p.as_str()) {
            Some(h) => Some(<[u8; 32]>::try_from(unhex(h)?.as_slice()).map_err(|_| "pkfp is not 32 bytes")?),
            None => None,
        };
        if pol.len() != 32 {
            return Err("pol is not a SHA-256 digest".into());
        }
        out.push(SignedPcrPolicy { pcrs, pkfp, pol, sig });
    }
    Ok(out)
}

fn unhex(s: &str) -> Result<Vec<u8>, String> {
    if s.len() % 2 != 0 || !s.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("not hex".into());
    }
    (0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).map_err(|e| e.to_string())).collect()
}

/// An RSA public key from PEM ("PUBLIC KEY", SubjectPublicKeyInfo), read with a minimal DER walk.
pub fn rsa_pub_from_pem(pem: &str) -> Result<RsaPub, String> {
    let b64: String = pem.lines().filter(|l| !l.starts_with("-----")).collect::<Vec<_>>().join("");
    if !pem.contains("-----BEGIN PUBLIC KEY-----") {
        return Err("the PCR public key must be a PEM \"PUBLIC KEY\" (SubjectPublicKeyInfo)".into());
    }
    let der = STANDARD.decode(b64.trim()).map_err(|_| "the PCR public key PEM is not base64")?;
    let fingerprint = sha256(&[&der]);
    // SEQUENCE { SEQUENCE { OID rsaEncryption, NULL }, BIT STRING { SEQUENCE { INTEGER n, INTEGER e } } }
    let (spki, _) = tlv(&der, 0x30)?;
    let (alg, rest) = tlv(spki, 0x30)?;
    if !alg.starts_with(&[0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]) {
        return Err("the PCR public key is not RSA".into());
    }
    let (bits, _) = tlv(rest, 0x03)?;
    let (rsa, _) = tlv(bits.get(1..).ok_or("empty bit string")?, 0x30)?;
    let (n, rest) = tlv(rsa, 0x02)?;
    let (e, _) = tlv(rest, 0x02)?;
    let n: Vec<u8> = n.iter().skip_while(|b| **b == 0).copied().collect();
    if n.len() != 256 && n.len() != 384 && n.len() != 512 {
        return Err("the PCR public key is RSA 2048, 3072 or 4096".into());
    }
    let e = e.iter().fold(0u64, |a, b| (a << 8) | *b as u64);
    let e = u32::try_from(e).map_err(|_| "RSA exponent too large")?;
    Ok(RsaPub { n, e, fingerprint })
}

fn tlv(d: &[u8], tag: u8) -> Result<(&[u8], &[u8]), String> {
    if d.first() != Some(&tag) {
        return Err(format!("DER: expected tag {tag:#x}"));
    }
    let l0 = *d.get(1).ok_or("DER: short")? as usize;
    let (len, off) = if l0 < 0x80 {
        (l0, 2)
    } else {
        let k = l0 & 0x7f;
        if k == 0 || k > 3 {
            return Err("DER: bad length".into());
        }
        (d.get(2..2 + k).ok_or("DER: short")?.iter().fold(0usize, |a, b| (a << 8) | *b as usize), 2 + k)
    };
    let body = d.get(off..off + len).ok_or("DER: short")?;
    Ok((body, &d[off + len..]))
}

/// TPML_PCR_SELECTION for one sha256 bank, marshalled (Part 2).
fn pcr_selection_bytes(pcrs: &[u8]) -> Vec<u8> {
    let mut sel = [0u8; 3];
    for &p in pcrs {
        sel[(p / 8) as usize] |= 1 << (p % 8);
    }
    let mut b = vec![0, 0, 0, 1, 0x00, 0x0b, 3];
    b.extend_from_slice(&sel);
    b
}

fn extend(digest: &[u8; 32], cc: u32, args: &[&[u8]]) -> [u8; 32] {
    let cc = cc.to_be_bytes();
    let mut parts: Vec<&[u8]> = vec![digest, &cc];
    parts.extend_from_slice(args);
    sha256(&parts)
}

fn policy_pcr_digest(prev: &[u8; 32], pcrs: &[u8], values: &[Vec<u8>]) -> [u8; 32] {
    let concat: Vec<u8> = values.concat();
    let pcr_digest = sha256(&[&concat]);
    extend(prev, CC_POLICY_PCR, &[&pcr_selection_bytes(pcrs), &pcr_digest])
}

/// The authValue: the PIN, and the second factor's 32 bytes when there is one, never stored.
pub fn auth_value(pin: &str, second: Option<&[u8]>) -> Zeroizing<[u8; 32]> {
    let mut parts: Vec<&[u8]> = vec![AUTH_TAG, pin.as_bytes()];
    if let Some(s) = second {
        parts.push(b"\x00second-factor\x00");
        parts.push(s);
    }
    Zeroizing::new(sha256(&parts))
}

fn slots(pcrs: &[u8]) -> Result<Vec<PcrSlot>, TpmFailure> {
    pcrs.iter().map(|&p| PcrSlot::try_from(1u32 << p).map_err(other)).collect()
}

pub struct Tpm {
    ctx: Context,
}

pub struct Sealed {
    pub public: Vec<u8>,
    pub private: Vec<u8>,
}

impl Tpm {
    pub fn open(tcti: &str) -> Result<Tpm, TpmFailure> {
        let conf = TctiNameConf::from_str(tcti).map_err(|e| TpmFailure::Other(format!("TCTI {tcti:?}: {e}")))?;
        let ctx = Context::new(conf).map_err(|e| TpmFailure::Other(format!("no TPM at {tcti}: {e}")))?;
        Ok(Tpm { ctx })
    }

    fn primary(&mut self) -> Result<KeyHandle, TpmFailure> {
        let attrs = ObjectAttributesBuilder::new()
            .with_fixed_tpm(true)
            .with_fixed_parent(true)
            .with_sensitive_data_origin(true)
            .with_user_with_auth(true)
            .with_no_da(true)
            .with_restricted(true)
            .with_decrypt(true)
            .build()
            .map_err(other)?;
        let params = PublicEccParametersBuilder::new_restricted_decryption_key(SymmetricDefinitionObject::AES_128_CFB, EccCurve::NistP256)
            .with_ecc_scheme(EccScheme::Null)
            .with_key_derivation_function_scheme(KeyDerivationFunctionScheme::Null)
            .build()
            .map_err(other)?;
        let public = PublicBuilder::new()
            .with_public_algorithm(PublicAlgorithm::Ecc)
            .with_name_hashing_algorithm(HashingAlgorithm::Sha256)
            .with_object_attributes(attrs)
            .with_ecc_parameters(params)
            .with_ecc_unique_identifier(EccPoint::default())
            .build()
            .map_err(other)?;
        let r = self.ctx.execute_with_nullauth_session(|c| c.create_primary(Hierarchy::Owner, public, None, None, None, None)).map_err(other)?;
        Ok(r.key_handle)
    }

    /// 32 bytes from the TPM's RNG (mixed with the OS's by the caller).
    pub fn random32(&mut self) -> Result<Zeroizing<Vec<u8>>, TpmFailure> {
        let d = self.ctx.get_random(32).map_err(other)?;
        Ok(Zeroizing::new(d.value().to_vec()))
    }

    /// The sha256-bank values of these PCRs, in ascending order.
    pub fn pcr_values(&mut self, pcrs: &[u8]) -> Result<Vec<Vec<u8>>, TpmFailure> {
        let mut out = Vec::new();
        for &p in pcrs {
            let sel = PcrSelectionListBuilder::new().with_selection(HashingAlgorithm::Sha256, &slots(&[p])?).build().map_err(other)?;
            let (_, _, digests) = self.ctx.execute_without_session(|c| c.pcr_read(sel)).map_err(other)?;
            let v = digests.value().first().ok_or_else(|| TpmFailure::Other(format!("PCR {p} not readable")))?.value().to_vec();
            out.push(v);
        }
        Ok(out)
    }

    /// The dictionary-attack state: failed tries so far and the TPM's maximum.
    pub fn lockout_state(&mut self) -> (Option<u32>, Option<u32>) {
        let read = |c: &mut Context, tag: PropertyTag| -> Option<u32> {
            match c.get_capability(CapabilityType::TpmProperties, tag as u32, 1) {
                Ok((CapabilityData::TpmProperties(list), _)) => list.find(tag).map(|p| p.value()),
                _ => None,
            }
        };
        (read(&mut self.ctx, PropertyTag::LockoutCounter), read(&mut self.ctx, PropertyTag::MaxAuthFail))
    }

    fn load_rsa_pub(&mut self, key: &RsaPub) -> Result<(KeyHandle, Vec<u8>), TpmFailure> {
        let attrs = ObjectAttributesBuilder::new().with_user_with_auth(true).with_sign_encrypt(true).with_decrypt(false).build().map_err(other)?;
        let bits = match key.n.len() {
            256 => RsaKeyBits::Rsa2048,
            384 => RsaKeyBits::Rsa3072,
            _ => RsaKeyBits::Rsa4096,
        };
        let exponent = RsaExponent::create(if key.e == 65537 { 0 } else { key.e }).map_err(other)?;
        let params = PublicRsaParametersBuilder::new_unrestricted_signing_key(RsaScheme::Null, bits, exponent).build().map_err(other)?;
        let public = PublicBuilder::new()
            .with_public_algorithm(PublicAlgorithm::Rsa)
            .with_name_hashing_algorithm(HashingAlgorithm::Sha256)
            .with_object_attributes(attrs)
            .with_rsa_parameters(params)
            .with_rsa_unique_identifier(PublicKeyRsa::try_from(key.n.clone()).map_err(other)?)
            .build()
            .map_err(other)?;
        let h = self.ctx.execute_without_session(|c| c.load_external_public(public, Hierarchy::Owner)).map_err(other)?;
        let name = self.ctx.tr_get_name(h.into()).map_err(other)?.value().to_vec();
        Ok((h, name))
    }

    /// The object's authPolicy for this policy, from the current PCR values.
    fn policy_digest(&mut self, policy: &Policy) -> Result<[u8; 32], TpmFailure> {
        let zero = [0u8; 32];
        let d = match policy {
            Policy::Literal { pcrs } => {
                let values = self.pcr_values(pcrs)?;
                policy_pcr_digest(&zero, pcrs, &values)
            }
            Policy::Signed { literal, key, .. } => {
                let (h, name) = self.load_rsa_pub(key)?;
                let _ = self.ctx.flush_context(h.into());
                let a = extend(&zero, CC_POLICY_AUTHORIZE, &[&name]);
                let mut d = sha256(&[&a]); // PolicyUpdate's second hash, with the empty policyRef
                if !literal.is_empty() {
                    let values = self.pcr_values(literal)?;
                    d = policy_pcr_digest(&d, literal, &values);
                }
                d
            }
        };
        Ok(extend(&d, CC_POLICY_AUTH_VALUE, &[]))
    }

    /// Seals `secret` (the 32-byte seed) under `auth` and `policy`; returns the blobs to store.
    pub fn seal(&mut self, secret: &[u8], auth: &[u8; 32], policy: &Policy) -> Result<Sealed, TpmFailure> {
        let digest = self.policy_digest(policy)?;
        let primary = self.primary()?;
        let attrs = ObjectAttributesBuilder::new()
            .with_fixed_tpm(true)
            .with_fixed_parent(true)
            .with_admin_with_policy(true)
            .with_user_with_auth(false)
            .with_no_da(false)
            .build()
            .map_err(other)?;
        let public = PublicBuilder::new()
            .with_public_algorithm(PublicAlgorithm::KeyedHash)
            .with_name_hashing_algorithm(HashingAlgorithm::Sha256)
            .with_object_attributes(attrs)
            .with_auth_policy(Digest::try_from(digest.to_vec()).map_err(other)?)
            .with_keyed_hash_parameters(PublicKeyedHashParameters::new(KeyedHashScheme::Null))
            .with_keyed_hash_unique_identifier(Digest::default())
            .build()
            .map_err(other)?;
        let data = SensitiveData::try_from(secret.to_vec()).map_err(other)?;
        let a = Auth::try_from(auth.to_vec()).map_err(other)?;
        let r = self.ctx.execute_with_nullauth_session(|c| c.create(primary, public, Some(a), Some(data), None, None));
        let _ = self.ctx.flush_context(primary.into());
        let r = r.map_err(other)?;
        Ok(Sealed { public: r.out_public.marshall().map_err(other)?, private: r.out_private.value().to_vec() })
    }

    fn classify(&mut self, e: tss_esapi::Error) -> TpmFailure {
        if let tss_esapi::Error::Tss2Error(rc) = e {
            match rc.kind() {
                Some(Tss2ResponseCodeKind::AuthFail) | Some(Tss2ResponseCodeKind::BadAuth) => {
                    let (counter, max) = self.lockout_state();
                    return TpmFailure::WrongPin { counter, max };
                }
                Some(Tss2ResponseCodeKind::Lockout) => return TpmFailure::Lockout,
                Some(Tss2ResponseCodeKind::PolicyFail) | Some(Tss2ResponseCodeKind::Value) => {
                    return TpmFailure::BootStateChanged("the PCR values are not the ones the seed was sealed to".into())
                }
                Some(Tss2ResponseCodeKind::Integrity) => return TpmFailure::NotThisTpm,
                _ => {}
            }
        }
        TpmFailure::Other(e.to_string())
    }

    /// Opens the seal: the policy replayed in a salted, response-encrypted policy session, then TPM2_Unseal.
    pub fn unseal(&mut self, sealed: &Sealed, auth: &[u8; 32], policy: &Policy) -> Result<Zeroizing<Vec<u8>>, TpmFailure> {
        let public = Public::unmarshall(&sealed.public).map_err(other)?;
        let private = Private::try_from(sealed.private.clone()).map_err(other)?;
        let primary = self.primary()?;
        let mut handles: Vec<ObjectHandle> = vec![primary.into()];
        let result = (|| {
            let item = match self.ctx.execute_with_nullauth_session(|c| c.load(primary, private, public)) {
                Ok(h) => h,
                Err(e) => return Err(self.classify(e)),
            };
            handles.push(item.into());
            let session = self
                .ctx
                .start_auth_session(Some(primary), None, None, SessionType::Policy, SymmetricDefinition::AES_128_CFB, HashingAlgorithm::Sha256)
                .map_err(other)?
                .ok_or_else(|| TpmFailure::Other("no session".into()))?;
            let (attrs, mask) = SessionAttributesBuilder::new().with_continue_session(true).with_encrypt(true).build();
            self.ctx.tr_sess_set_attributes(session, attrs, mask).map_err(other)?;
            let ps = PolicySession::try_from(session).map_err(other)?;
            handles.push(ObjectHandle::from(tss_esapi::handles::SessionHandle::from(session)));
            match policy {
                Policy::Literal { pcrs } => {
                    let sel = PcrSelectionListBuilder::new().with_selection(HashingAlgorithm::Sha256, &slots(pcrs)?).build().map_err(other)?;
                    self.ctx.execute_without_session(|c| c.policy_pcr(ps, Digest::default(), sel)).map_err(other)?;
                }
                Policy::Signed { literal, signed, key, signatures } => {
                    let sel = PcrSelectionListBuilder::new().with_selection(HashingAlgorithm::Sha256, &slots(signed)?).build().map_err(other)?;
                    self.ctx.execute_without_session(|c| c.policy_pcr(ps, Digest::default(), sel)).map_err(other)?;
                    let now = self.ctx.execute_without_session(|c| c.policy_get_digest(ps)).map_err(other)?.value().to_vec();
                    let entry = signatures
                        .iter()
                        .find(|s| s.pcrs == *signed && s.pol == now && s.pkfp.is_none_or(|f| f == key.fingerprint))
                        .ok_or_else(|| TpmFailure::BootStateChanged(format!("no policy signed by the owner's key covers this boot's PCR {signed:?}")))?;
                    let (kh, name) = self.load_rsa_pub(key)?;
                    handles.push(kh.into());
                    let ahash = Digest::try_from(sha256(&[&entry.pol]).to_vec()).map_err(other)?;
                    let sig = Signature::RsaSsa(RsaSignature::create(HashingAlgorithm::Sha256, PublicKeyRsa::try_from(entry.sig.clone()).map_err(other)?).map_err(other)?);
                    let ticket = match self.ctx.execute_without_session(|c| c.verify_signature(kh, ahash, sig)) {
                        Ok(t) => t,
                        Err(_) => return Err(TpmFailure::BootStateChanged("the PCR policy's signature does not verify with the owner's key".into())),
                    };
                    let name = tss_esapi::structures::Name::try_from(name).map_err(other)?;
                    self.ctx
                        .execute_without_session(|c| c.policy_authorize(ps, Digest::try_from(entry.pol.clone())?, Nonce::default(), &name, ticket))
                        .map_err(|e| TpmFailure::BootStateChanged(format!("PolicyAuthorize refused: {e}")))?;
                    if !literal.is_empty() {
                        let sel = PcrSelectionListBuilder::new().with_selection(HashingAlgorithm::Sha256, &slots(literal)?).build().map_err(other)?;
                        self.ctx.execute_without_session(|c| c.policy_pcr(ps, Digest::default(), sel)).map_err(other)?;
                    }
                }
            }
            self.ctx.execute_without_session(|c| c.policy_auth_value(ps)).map_err(other)?;
            self.ctx.tr_set_auth(item.into(), Auth::try_from(auth.to_vec()).map_err(other)?).map_err(other)?;
            match self.ctx.execute_with_session(Some(session), |c| c.unseal(item.into())) {
                Ok(data) => Ok(Zeroizing::new(data.value().to_vec())),
                Err(e) => Err(self.classify(e)),
            }
        })();
        for h in handles.into_iter().rev() {
            let _ = self.ctx.flush_context(h);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selection_bytes_put_each_pcr_in_its_bit() {
        assert_eq!(pcr_selection_bytes(&[7]), vec![0, 0, 0, 1, 0, 0x0b, 3, 0x80, 0, 0]);
        assert_eq!(pcr_selection_bytes(&[0, 2, 4, 7, 9, 11]), vec![0, 0, 0, 1, 0, 0x0b, 3, 0x95, 0x0a, 0]);
    }

    #[test]
    fn parses_systemd_measure_json() {
        let j = r#"{"sha256":[{"pcrs":[11],"pkfp":"00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff","pol":"aa00000000000000000000000000000000000000000000000000000000000000","sig":"AAEC"}]}"#;
        let p = parse_signature_json(j).unwrap();
        assert_eq!(p[0].pcrs, vec![11]);
        assert_eq!(p[0].sig, vec![0, 1, 2]);
        assert!(parse_signature_json(r#"{"sha256":[{"pcrs":[11],"pol":"ab","sig":"AA"}]}"#).is_err());
    }
}
