//! What the key host checks and builds around one signature, as Purser's server checks it (src/passkey/webauthn.ts,
//! src/lib/challengeDomain.ts, src/lib/terms.ts, src/passkey/mlDsa.ts):
//!
//!   terms_sha256 = SHA-256(JCS(terms))                                  recomputed here from the terms themselves
//!   decision hash = terms_sha256 (approve) or SHA-256("kit11 reject v1 " || terms_sha256) (reject)
//!   challenge    = base64url(SHA-256("purser/approve/v1" || the 32 bytes of the decision hash))
//!   clientDataJSON: type "webauthn.get", that challenge, an origin configured for the RP, not cross-origin
//!   authenticatorData = SHA-256(rpId) || flags UP|UV (0x05) || signCount 0, built here (the host is the authenticator)
//!   signed bytes = authenticatorData || SHA-256(clientDataJSON), ML-DSA-65 pure, empty context (RFC 9964 section 5)
//!
//! The public key leaves as the COSE AKP key RFC 9964 registers: {1: 7, 3: -49, -1: bstr(1952)}.

use crate::jcs::{self, J};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use sha2::{Digest, Sha256};

pub const APPROVE_TAG: &str = "purser/approve/v1";
pub const TERMS_V1: &str = "kit11.approval-terms/v1";
pub const TERMS_V2: &str = "kit11.approval-terms/v2";
pub const ML_DSA_65_COSE_ALG: i64 = -49;
pub const ML_DSA_65_PUBLIC_KEY: usize = 1952;
pub const ML_DSA_65_SIGNATURE: usize = 3309;
/// RFC 9881: id-ml-dsa-65.
const ML_DSA_65_OID_DER: [u8; 11] = [0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x03, 0x12];

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn b64u(b: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(b)
}

pub fn unb64u(s: &str) -> Result<Vec<u8>, String> {
    if s.is_empty() || !s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err("not base64url".into());
    }
    URL_SAFE_NO_PAD.decode(s).map_err(|_| "not base64url".to_string())
}

fn unhex32(s: &str) -> Result<[u8; 32], String> {
    if s.len() != 64 || !s.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c)) {
        return Err("a hash is 64 lowercase hex characters".into());
    }
    let mut out = [0u8; 32];
    for (i, o) in out.iter_mut().enumerate() {
        *o = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Approve,
    Reject,
}

/// What the confirmation window shows: read from the terms the host hashed itself, never from a separate field.
#[derive(Debug, Clone)]
pub struct TermsView {
    pub terms_sha256: String,
    pub decision_sha256: String,
    pub kind: String,
    pub proposal_id: String,
    pub payee: Option<String>,
    pub amount: Option<String>,
    pub currency: Option<String>,
    pub expires_at: String,
    pub test_money: Option<bool>,
}

fn is_iso_utc(s: &str) -> bool {
    // 2026-11-15T04:40:06Z or 2026-11-15T04:40:06.000Z, as src/lib/terms.ts ISO_UTC.
    let b = s.as_bytes();
    let digits = |r: std::ops::Range<usize>| r.into_iter().all(|i| b.get(i).is_some_and(|c| c.is_ascii_digit()));
    let base = b.len() >= 20
        && digits(0..4) && b[4] == b'-' && digits(5..7) && b[7] == b'-' && digits(8..10) && b[10] == b'T'
        && digits(11..13) && b[13] == b':' && digits(14..16) && b[16] == b':' && digits(17..19);
    base && (b.len() == 20 && b[19] == b'Z' || b.len() == 24 && b[19] == b'.' && digits(20..23) && b[23] == b'Z')
}

/// Seconds since the Unix epoch of an ISO-8601 UTC timestamp (as is_iso_utc accepts), or None.
pub fn epoch_seconds(s: &str) -> Option<i64> {
    if !is_iso_utc(s) {
        return None;
    }
    let n = |r: std::ops::Range<usize>| s[r].parse::<i64>().ok();
    let (y, m, d, hh, mm, ss) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mm > 59 || ss > 60 {
        return None;
    }
    // Days from civil (Howard Hinnant's algorithm).
    let (y2, m2) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = if y2 >= 0 { y2 } else { y2 - 399 } / 400;
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(days * 86400 + hh * 3600 + mm * 60 + ss)
}

fn short(s: &str) -> String {
    s.chars().take(140).collect()
}

/// Checks Purser's approval terms and returns what the person is shown, with both hashes recomputed here.
pub fn view_terms(terms: &J, decision: Decision, now_epoch: i64) -> Result<TermsView, String> {
    let J::Obj(_) = terms else { return Err("the terms are a JSON object".into()) };
    let schema = terms.str("schema").ok_or("the terms carry a schema")?;
    if schema != TERMS_V1 && schema != TERMS_V2 {
        return Err(format!("unknown terms schema {schema:?}"));
    }
    if schema == TERMS_V2 && !matches!(terms.get("payee_check"), Some(J::Obj(_))) {
        return Err("v2 terms carry payee_check".into());
    }
    let kind = terms.str("kind").ok_or("the terms carry a kind")?;
    if kind == "owners_execute" {
        // Its challenge is an on-chain digest (src/metal/ownersExecute.ts) and its signer must be a P-256 passkey.
        return Err("owners_execute terms are signed with a P-256 passkey, not this one".into());
    }
    let proposal_id = terms.str("proposal_id").ok_or("the terms carry a proposal_id")?;
    let expires_at = terms.str("expires_at").ok_or("the terms carry expires_at")?;
    let exp = epoch_seconds(expires_at).ok_or("expires_at must be UTC ISO-8601 with Z")?;
    if exp <= now_epoch {
        return Err(format!("these terms expired at {expires_at}"));
    }
    let canonical = jcs::canonical(terms);
    let terms_hash = sha256(&[canonical.as_bytes()]);
    let terms_hex = hex(&terms_hash);
    let decision_hex = match decision {
        Decision::Approve => terms_hex.clone(),
        Decision::Reject => hex(&sha256(&[format!("kit11 reject v1 {terms_hex}").as_bytes()])),
    };
    let payee = ["beneficiary_name", "payee", "vendor", "supplier", "merchant"].iter().find_map(|k| terms.str(k)).map(short);
    let amount = ["amount", "total"].iter().find_map(|k| terms.str(k)).map(short);
    let currency = terms.str("currency").map(short);
    let test_money = match terms.get("test_money") {
        Some(J::Bool(b)) => Some(*b),
        _ => None,
    };
    Ok(TermsView {
        terms_sha256: terms_hex,
        decision_sha256: decision_hex,
        kind: short(kind),
        proposal_id: short(proposal_id),
        payee,
        amount,
        currency,
        expires_at: expires_at.to_string(),
        test_money,
    })
}

/// The challenge a passkey signs for a decision over `decision_hex` (src/lib/challengeDomain.ts approvalChallengeOf).
pub fn approval_challenge(decision_hex: &str) -> Result<String, String> {
    let h = unhex32(decision_hex)?;
    Ok(b64u(&sha256(&[APPROVE_TAG.as_bytes(), &h])))
}

/// Checks the clientDataJSON the extension built: an assertion, for exactly this challenge, from a configured origin.
pub fn check_client_data(client_data: &[u8], expected_challenge: &str, origins: &[String]) -> Result<String, String> {
    let text = std::str::from_utf8(client_data).map_err(|_| "clientDataJSON is not UTF-8")?;
    let cd = jcs::parse(text).map_err(|e| format!("clientDataJSON: {e}"))?;
    if cd.str("type") != Some("webauthn.get") {
        return Err("clientDataJSON.type must be webauthn.get".into());
    }
    let challenge = cd.str("challenge").ok_or("clientDataJSON has no challenge")?;
    if challenge != expected_challenge {
        return Err("the challenge is not the one these terms give: refused".into());
    }
    let origin = cd.str("origin").ok_or("clientDataJSON has no origin")?;
    if !origins.iter().any(|o| o == origin) {
        return Err(format!("origin {origin:?} is not configured for this relying party"));
    }
    match cd.get("crossOrigin") {
        None | Some(J::Bool(false)) => {}
        _ => return Err("cross-origin assertions are refused".into()),
    }
    if cd.get("topOrigin").is_some() {
        return Err("topOrigin (an iframe) is refused".into());
    }
    Ok(origin.to_string())
}

/// authenticatorData: rpIdHash, flags UP (0x01) and UV (0x04), signCount 0 (the host keeps no counter).
pub fn authenticator_data(rp_id: &str) -> Vec<u8> {
    let mut a = sha256(&[rp_id.as_bytes()]).to_vec();
    a.push(0x05);
    a.extend_from_slice(&[0, 0, 0, 0]);
    a
}

/// The COSE AKP public key (RFC 9964): canonical CBOR map {1: 7, 3: -49, -1: bstr}.
pub fn cose_akp(public_key: &[u8]) -> Vec<u8> {
    assert_eq!(public_key.len(), ML_DSA_65_PUBLIC_KEY);
    let mut c = vec![0xa3, 0x01, 0x07, 0x03, 0x38, 0x30, 0x20, 0x59];
    c.extend_from_slice(&(public_key.len() as u16).to_be_bytes());
    c.extend_from_slice(public_key);
    c
}

fn der(tag: u8, body: &[u8]) -> Vec<u8> {
    let n = body.len();
    let mut out = vec![tag];
    if n < 0x80 {
        out.push(n as u8);
    } else if n < 0x100 {
        out.extend_from_slice(&[0x81, n as u8]);
    } else {
        out.extend_from_slice(&[0x82, (n >> 8) as u8, n as u8]);
    }
    out.extend_from_slice(body);
    out
}

/// SHA-256 of the key's SubjectPublicKeyInfo (RFC 9881 section 4), the fingerprint src/passkey/ledger.ts shows.
pub fn spki_sha256(public_key: &[u8]) -> String {
    let alg = der(0x30, &ML_DSA_65_OID_DER);
    let mut bits = vec![0u8];
    bits.extend_from_slice(public_key);
    let mut body = alg;
    body.extend_from_slice(&der(0x03, &bits));
    hex(&sha256(&[&der(0x30, &body)]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recomputes_a_committed_terms_hash() {
        // docs/film/under-the-hood/try-proof.json: the terms of P-0001 and the canonical text the server wrote.
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../docs/film/under-the-hood/try-proof.json");
        let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let canonical = doc["canonical"].as_str().unwrap();
        let terms = jcs::parse(&serde_json::to_string(&doc["terms"]).unwrap()).unwrap();
        assert_eq!(jcs::canonical(&terms), canonical);
        let v = view_terms(&terms, Decision::Approve, 0).unwrap();
        assert_eq!(v.terms_sha256, hex(&sha256(&[canonical.as_bytes()])));
        assert_eq!(v.terms_sha256, doc["terms_sha256"].as_str().unwrap());
        assert_eq!(v.payee.as_deref(), Some("Bergtex Textil GmbH"));
        assert_eq!(v.amount.as_deref(), Some("1850.00"));
        assert_eq!(v.currency.as_deref(), Some("EUR"));
    }

    #[test]
    fn refuses_expired_and_unknown_terms() {
        let t = jcs::parse(r#"{"schema":"kit11.approval-terms/v1","kind":"invoice_payment","proposal_id":"P-1","expires_at":"2026-01-01T00:00:00Z"}"#).unwrap();
        assert!(view_terms(&t, Decision::Approve, epoch_seconds("2026-01-01T00:00:01Z").unwrap()).is_err());
        assert!(view_terms(&t, Decision::Approve, 0).is_ok());
        let u = jcs::parse(r#"{"schema":"other","kind":"x","proposal_id":"P-1","expires_at":"2026-01-01T00:00:00Z"}"#).unwrap();
        assert!(view_terms(&u, Decision::Approve, 0).is_err());
    }

    #[test]
    fn epoch_matches_known_values() {
        assert_eq!(epoch_seconds("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(epoch_seconds("2026-12-04T00:00:00.000Z"), Some(1_796_342_400));
        assert_eq!(epoch_seconds("2026-12-04 00:00:00Z"), None);
    }
}
