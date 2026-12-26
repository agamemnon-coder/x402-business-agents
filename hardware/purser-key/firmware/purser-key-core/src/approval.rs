//! The approval ceremony on the device, as types: a request is checked and bound to the browser's clientDataJSON
//! ([`check`] for payment terms, [`check_binding`] for binding the post-quantum key to the passkey), drawn
//! ([`Checked::show`]), confirmed by a verified person's press after the screen was up long enough to read
//! ([`Shown::confirm`]), and only then signed, once per leg ([`Confirmed::messages`]).
//!
//! Each step consumes the one before, and [`Confirmed`] has no public constructor, so firmware built on this crate
//! cannot sign an approval it has not shown:
//!
//! ```compile_fail
//! use purser_key_core::approval::Confirmed;
//! let c = Confirmed { view: todo!(), rp_id_hash: [0u8; 32], client_data_hash: [0u8; 32] }; // private: only Shown::confirm makes one
//! ```
//!
//! **The core property**: the device recomputes terms_sha256 from the very bytes it draws, then the challenge
//! SHA-256("purser/approve/v1" ‖ terms_sha256), and refuses unless the clientDataJSON it signs carries exactly that
//! challenge. What is signed is a standard WebAuthn assertion (authenticatorData ‖ SHA-256(clientDataJSON)), so
//! Purser's server verifies the classical leg (ES256) and the ML-DSA leg (RFC 9964) as it verifies any passkey.

use core::fmt::Write;

use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::cbor::CborError;
use crate::display::{self, DisplayError, Line, Screen};
use crate::jcs::{self, JcsError, Member};
use crate::sanitize;
use crate::webauthn::{self, AssertionMessage};

/// The tag of an approval's challenge (src/lib/challengeDomain.ts).
pub const APPROVE_TAG: &[u8] = b"purser/approve/v1";
/// The prefix of the text whose SHA-256 binds a post-quantum leg to its passkey (src/passkey/pqLeg.ts pqBindHash).
pub const BIND_TAG: &str = "purser.pq-leg.bind/v1";
/// The tag of the pair hash that binds the two legs of one approval ([`pair_sha256`]).
pub const PAIR_TAG: &[u8] = b"purser.key-pair/v1";
/// How long the screen must have been up before a press counts, in milliseconds: a press already under way when
/// the screen changed is not a confirmation of the new screen.
pub const MIN_READ_MS: u32 = 1500;

/// Why the device will not sign.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApprovalError {
    /// The terms cannot be shown.
    Display(DisplayError),
    /// The request is for another relying party than the credential's.
    RpId,
    /// The clientDataJSON is malformed or names a member twice.
    ClientData,
    /// clientDataJSON.type is not "webauthn.get".
    Type,
    /// clientDataJSON.challenge is not SHA-256("purser/approve/v1" ‖ the hash of what the device shows).
    Challenge,
    /// clientDataJSON.origin is not one of the device's allowed Purser origins.
    Origin,
    /// The request came from a cross-origin frame (crossOrigin true, or a topOrigin).
    CrossOrigin,
    /// The display driver did not confirm the screen was drawn.
    NotShown,
    /// No verified person (PIN or fingerprint), or no press.
    NotConfirmed,
    /// The press came before the screen had been up [`MIN_READ_MS`].
    TooFast,
    /// The authenticator data could not be written.
    Encoding,
}

impl From<DisplayError> for ApprovalError {
    fn from(e: DisplayError) -> Self {
        ApprovalError::Display(e)
    }
}

impl From<JcsError> for ApprovalError {
    fn from(_: JcsError) -> Self {
        ApprovalError::ClientData
    }
}

impl From<CborError> for ApprovalError {
    fn from(_: CborError) -> Self {
        ApprovalError::Encoding
    }
}

/// SHA-256 of the canonical terms bytes: Purser's terms_sha256.
pub fn terms_sha256(canonical_terms: &[u8]) -> [u8; 32] {
    Sha256::digest(canonical_terms).into()
}

/// The approval challenge: SHA-256("purser/approve/v1" ‖ the 32 bytes of the hash).
pub fn approval_challenge(signed_sha256: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(APPROVE_TAG);
    h.update(signed_sha256);
    h.finalize().into()
}

/// base64url without padding (WebAuthn's encoding of challenges and credential ids), into `out`; returns the length.
pub fn b64url(bytes: &[u8], out: &mut [u8]) -> usize {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut o = 0;
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        for k in 0..chunk.len() + 1 {
            if o < out.len() {
                out[o] = A[((n >> (18 - 6 * k)) & 63) as usize];
            }
            o += 1;
        }
    }
    o.min(out.len())
}

/// base64url without padding of 32 bytes (43 characters), as WebAuthn writes a challenge in clientDataJSON.
pub fn b64url_32(bytes: &[u8; 32], out: &mut [u8; 43]) {
    b64url(bytes, out);
}

/// What the device is configured for: the Purser relying party its approval credentials belong to, and the
/// origins it accepts in clientDataJSON.
pub struct Policy<'p> {
    /// The RP ID of the approval credentials.
    pub rp_id: &'p str,
    /// Exact origins (scheme, host and port), e.g. `https://kit11.example`.
    pub origins: &'p [&'p str],
}

/// An approval request as the host hands it over (the Purser extension of getAssertion).
pub struct Request<'a> {
    /// The RP ID the request is for.
    pub rp_id: &'a str,
    /// The canonical terms (RFC 8785 JSON).
    pub terms: &'a [u8],
    /// The browser's clientDataJSON, whose SHA-256 the assertion signs.
    pub client_data_json: &'a [u8],
}

/// A request to bind the device's ML-DSA credential to its ES256 credential (Purser's pqBindHash): the device
/// computes the hash itself from its own two credentials, so the host cannot have it bind a key it does not hold.
pub struct BindRequest<'a> {
    /// The RP ID.
    pub rp_id: &'a str,
    /// The ES256 (passkey) credential id.
    pub classical_id: &'a [u8],
    /// The ML-DSA (leg) credential id.
    pub pq_id: &'a [u8],
    /// The leg's algorithm.
    pub pq_alg: i32,
    /// SHA-256 of the leg's SubjectPublicKeyInfo, computed by the device from the key it holds.
    pub pq_spki_sha256: [u8; 32],
    /// The browser's clientDataJSON.
    pub client_data_json: &'a [u8],
}

/// Whether this text is the challenge, character for character (in constant time).
fn is_challenge(text: &[u8], challenge: &[u8; 32]) -> bool {
    let mut want = [0u8; 43];
    b64url_32(challenge, &mut want);
    text.len() == 43 && (bool::from(text.ct_eq(want.as_slice())) || cfg!(all(kani, feature = "mut_any_challenge")))
}

fn check_client_data(cdj: &[u8], challenge: &[u8; 32], origins: &[&str]) -> Result<(), ApprovalError> {
    let (mut ty, mut ch, mut or, mut cross) = (None, None, None, None);
    let mut top = false;
    jcs::for_each_member(cdj, false, |name, m| {
        let slot = match name {
            b"type" => &mut ty,
            b"challenge" => &mut ch,
            b"origin" => &mut or,
            b"crossOrigin" => &mut cross,
            b"topOrigin" => {
                top = true;
                return Ok(());
            }
            _ => return Ok(()), // browsers may add members (WebAuthn L3 section 5.8.1); they are ignored
        };
        if slot.replace(m).is_some() {
            return Err(ApprovalError::ClientData);
        }
        Ok(())
    })?;
    match ty {
        Some(Member::Text("webauthn.get")) => {}
        _ => return Err(ApprovalError::Type),
    }
    match ch {
        Some(Member::Text(c)) if is_challenge(c.as_bytes(), challenge) => {}
        _ => return Err(ApprovalError::Challenge),
    }
    match or {
        Some(Member::Text(o)) if origins.contains(&o) => {}
        _ => return Err(ApprovalError::Origin),
    }
    match cross {
        None | Some(Member::Raw(b"false")) => {}
        _ => return Err(ApprovalError::CrossOrigin),
    }
    if top {
        return Err(ApprovalError::CrossOrigin);
    }
    Ok(())
}

/// What the screen shows for a binding.
#[derive(Debug)]
pub struct Binding<'a> {
    /// The RP the keys belong to (checked by [`sanitize::check`]).
    pub rp_id: &'a str,
    /// The first 8 base64url characters of the ES256 credential id.
    pub classical_id: Line<16>,
    /// The first 8 base64url characters of the ML-DSA credential id.
    pub pq_id: Line<16>,
    /// The leg's algorithm.
    pub pq_alg: i32,
    /// The ends of the binding hash.
    pub hash_ends: Line<24>,
}

/// What the device will draw for a checked request.
#[derive(Debug)]
#[allow(clippy::large_enum_variant)] // no allocator to box with; one lives on the stack at a time
pub enum View<'a> {
    /// A payment's terms.
    Payment(Screen<'a>),
    /// Binding the post-quantum key to the passkey.
    Binding(Binding<'a>),
}

/// A request checked and bound to clientDataJSON; not yet shown.
pub struct Checked<'a> {
    view: View<'a>,
    signed_sha256: [u8; 32],
    rp_id_hash: [u8; 32],
    client_data_hash: [u8; 32],
}

/// Checks a payment approval against the device's policy: the RP, the terms (canonical, renderable, no unsafe
/// text), and that clientDataJSON carries exactly the challenge of **these** terms, for an allowed origin.
pub fn check<'a>(req: &Request<'a>, policy: &Policy<'_>) -> Result<Checked<'a>, ApprovalError> {
    if req.rp_id != policy.rp_id {
        return Err(ApprovalError::RpId);
    }
    let hash = terms_sha256(req.terms);
    let screen = display::screen_for(req.terms, &hash)?;
    check_client_data(req.client_data_json, &approval_challenge(&hash), policy.origins)?;
    Ok(Checked {
        view: View::Payment(screen),
        signed_sha256: hash,
        rp_id_hash: Sha256::digest(req.rp_id.as_bytes()).into(),
        client_data_hash: Sha256::digest(req.client_data_json).into(),
    })
}

/// The binding hash Purser's server computes (src/passkey/pqLeg.ts pqBindHash): SHA-256 of
/// "purser.pq-leg.bind/v1\n" ‖ base64url(passkey id) ‖ "\n" ‖ base64url(leg id) ‖ "\n" ‖ hex(SHA-256(leg SPKI)).
pub fn bind_sha256(classical_id: &[u8], pq_id: &[u8], pq_spki_sha256: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    let mut b = [0u8; 128];
    h.update(BIND_TAG.as_bytes());
    h.update(b"\n");
    let n = b64url(&classical_id[..classical_id.len().min(90)], &mut b);
    h.update(&b[..n]);
    h.update(b"\n");
    let n = b64url(&pq_id[..pq_id.len().min(90)], &mut b);
    h.update(&b[..n]);
    h.update(b"\n");
    const HEX: &[u8; 16] = b"0123456789abcdef";
    for (i, byte) in pq_spki_sha256.iter().enumerate() {
        b[2 * i] = HEX[usize::from(byte >> 4)];
        b[2 * i + 1] = HEX[usize::from(byte & 0x0f)];
    }
    h.update(&b[..64]);
    h.finalize().into()
}

/// The pair hash both legs of one approval carry in their signed authenticator data (extension purser-pair):
/// SHA-256("purser.key-pair/v1" ‖ 0x00 ‖ clientDataHash ‖ SHA-256(ES256 credential id) ‖ SHA-256(ML-DSA credential
/// id) ‖ ES256 signCount ‖ ML-DSA signCount), the counters as 4 bytes big-endian. Each signature then says which
/// other signature it was made with: a leg cannot be paired with a leg of another approval, another device or
/// another key, and a verifier accepts both legs or neither (src/passkey/purserKeyPair.ts).
pub fn pair_sha256(
    client_data_hash: &[u8; 32],
    classical_id: &[u8],
    classical_count: u32,
    pq_id: &[u8],
    pq_count: u32,
) -> [u8; 32] {
    let c: [u8; 32] = Sha256::digest(classical_id).into();
    let p: [u8; 32] = Sha256::digest(pq_id).into();
    Sha256::new()
        .chain_update(PAIR_TAG)
        .chain_update([0u8])
        .chain_update(client_data_hash)
        .chain_update(c)
        .chain_update(p)
        .chain_update(classical_count.to_be_bytes())
        .chain_update(pq_count.to_be_bytes())
        .finalize()
        .into()
}

/// Checks a binding: the RP, and that clientDataJSON carries the challenge of the binding of **these** two keys.
pub fn check_binding<'a>(req: &BindRequest<'a>, policy: &Policy<'_>) -> Result<Checked<'a>, ApprovalError> {
    if req.rp_id != policy.rp_id {
        return Err(ApprovalError::RpId);
    }
    if req.classical_id.len() > 90 || req.pq_id.len() > 90 {
        return Err(ApprovalError::ClientData);
    }
    sanitize::check(req.rp_id).map_err(|u| ApprovalError::Display(DisplayError::Unsafe("rp_id", u)))?;
    let hash = bind_sha256(req.classical_id, req.pq_id, &req.pq_spki_sha256);
    check_client_data(req.client_data_json, &approval_challenge(&hash), policy.origins)?;
    let short = |id: &[u8]| {
        let mut b = [0u8; 12];
        let n = b64url(&id[..id.len().min(9)], &mut b);
        let mut l = Line::<16>::new();
        let _ = l.write_str(core::str::from_utf8(&b[..n.min(8)]).unwrap_or("?"));
        l
    };
    Ok(Checked {
        view: View::Binding(Binding {
            rp_id: req.rp_id,
            classical_id: short(req.classical_id),
            pq_id: short(req.pq_id),
            pq_alg: req.pq_alg,
            hash_ends: display::hash_ends(&hash),
        }),
        signed_sha256: hash,
        rp_id_hash: Sha256::digest(req.rp_id.as_bytes()).into(),
        client_data_hash: Sha256::digest(req.client_data_json).into(),
    })
}

impl<'a> Checked<'a> {
    /// What to draw.
    pub fn view(&self) -> &View<'a> {
        &self.view
    }

    /// The payment screen, when this is a payment.
    pub fn screen(&self) -> Option<&Screen<'a>> {
        match &self.view {
            View::Payment(s) => Some(s),
            View::Binding(_) => None,
        }
    }

    /// The hash the challenge was made from: terms_sha256, or the binding hash.
    pub fn signed_sha256(&self) -> &[u8; 32] {
        &self.signed_sha256
    }

    /// terms_sha256 of a payment request (the binding hash for a binding).
    pub fn terms_sha256(&self) -> &[u8; 32] {
        &self.signed_sha256
    }

    /// SHA-256(clientDataJSON): what CTAP's clientDataHash must equal.
    pub fn client_data_hash(&self) -> &[u8; 32] {
        &self.client_data_hash
    }

    /// Draws the screen with `draw`, which returns true once the panel shows it (an e-paper refresh completed).
    pub fn show(self, draw: impl FnOnce(&View<'a>) -> bool) -> Result<Shown<'a>, ApprovalError> {
        if draw(&self.view) {
            Ok(Shown { checked: self })
        } else {
            Err(ApprovalError::NotShown)
        }
    }
}

/// The screen is on the panel.
pub struct Shown<'a> {
    checked: Checked<'a>,
}

/// What the person did, as the secure side of the device read it from the sensor, the PIN check and the switch.
#[derive(Debug, Clone, Copy)]
pub struct UserAction {
    /// The person was verified: the PIN was verified for this request (or, on the product, a fingerprint matched).
    pub verified: bool,
    /// The confirm button was pressed and released.
    pub pressed: bool,
    /// Milliseconds between the end of the screen refresh and the press.
    pub ms_after_shown: u32,
}

impl<'a> Shown<'a> {
    /// What is on the panel.
    pub fn view(&self) -> &View<'a> {
        &self.checked.view
    }

    /// The person's confirmation of the screen on the panel.
    pub fn confirm(self, action: UserAction) -> Result<Confirmed<'a>, ApprovalError> {
        if !(action.verified && action.pressed) && !cfg!(all(kani, feature = "mut_no_button")) {
            return Err(ApprovalError::NotConfirmed);
        }
        if action.ms_after_shown < MIN_READ_MS {
            return Err(ApprovalError::TooFast);
        }
        Ok(Confirmed {
            view: self.checked.view,
            rp_id_hash: self.checked.rp_id_hash,
            #[cfg(not(all(kani, feature = "mut_other_hash")))]
            client_data_hash: self.checked.client_data_hash,
            #[cfg(all(kani, feature = "mut_other_hash"))]
            client_data_hash: self.checked.signed_sha256,
        })
    }
}

/// A confirmed approval: good for exactly one signature per leg.
pub struct Confirmed<'a> {
    view: View<'a>,
    rp_id_hash: [u8; 32],
    client_data_hash: [u8; 32],
}

/// One leg of a signature: its credential, the credential's counter value and how the person was verified.
#[derive(Debug, Clone, Copy)]
pub struct Leg<'m> {
    /// The credential id that signs this leg (both ids go into the pair hash).
    pub credential_id: &'m [u8],
    /// This credential's signature counter, already incremented and stored before this signature.
    pub sign_count: u32,
    /// The purser-uv value ("pin").
    pub uv_method: &'m str,
}

/// What each leg signs, made once from a [`Confirmed`] approval, and what the screen showed.
pub struct Signing<'a> {
    /// The classical (ES256) leg's message.
    pub classical: AssertionMessage,
    /// The post-quantum (ML-DSA) leg's message.
    pub pq: AssertionMessage,
    /// The pair hash both messages carry ([`pair_sha256`]).
    pub pair: [u8; 32],
    /// What was shown and confirmed (to draw "signed" under it).
    pub view: View<'a>,
}

impl<'a> Confirmed<'a> {
    /// The two messages (user present and verified, purser-uv and the pair hash of both legs in the signed bytes),
    /// one per leg; uses it up.
    pub fn messages(self, classical: Leg<'_>, pq: Leg<'_>) -> Result<Signing<'a>, ApprovalError> {
        let pair = pair_sha256(
            &self.client_data_hash,
            classical.credential_id,
            classical.sign_count,
            pq.credential_id,
            pq.sign_count,
        );
        let leg = |l: &Leg<'_>| {
            AssertionMessage::paired(
                &self.rp_id_hash,
                Some(l.uv_method),
                Some(&pair),
                l.sign_count,
                &self.client_data_hash,
            )
        };
        Ok(Signing { classical: leg(&classical)?, pq: leg(&pq)?, pair, view: self.view })
    }
}

/// The flags every approval signature carries: UP, UV and ED (purser-uv).
pub const FLAGS_APPROVAL: u8 = webauthn::FLAG_UP | webauthn::FLAG_UV | webauthn::FLAG_ED;

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::format;
    use std::string::String;

    /// Fictional test terms (test money only): the payee, invoice and IBAN are examples, not accounts.
    pub const SAMPLE_TERMS: &[u8] = br#"{"amount":"1850.00","currency":"EUR","expires_at":"2026-12-04T18:00:00Z","iban":"DE89370400440532013000","invoice_no":"DS-2026-0042","kind":"invoice_payment","payee":"Demo Supplier GmbH","payee_check":{"checked_at":"2026-12-04T09:00:00Z","provider_ref":"vop-test-0042","result":"match"},"proposal_id":"P-0042","schema":"kit11.approval-terms/v2"}"#;
    /// terms_sha256 and the approval challenge of SAMPLE_TERMS, computed independently with Node's crypto
    /// (createHash("sha256") over the same bytes, then over "purser/approve/v1" ‖ the 32 bytes).
    const SAMPLE_SHA256: &str = "0f2bc96f21a310d8d27f2be0eb9214cc3939e84df2cd61f0fcfc80f5b266b1b5";
    pub const SAMPLE_CHALLENGE_B64U: &str = "TGJd3eDDcEF15qrXeBtiCQ0d53aqetty3lIXoChu1dw";
    pub const ORIGIN: &str = "https://purser.example";

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    pub fn client_data(challenge: &str, extra: &str) -> String {
        format!(r#"{{"type":"webauthn.get","challenge":"{challenge}","origin":"{ORIGIN}","crossOrigin":false{extra}}}"#)
    }

    pub fn policy() -> Policy<'static> {
        Policy { rp_id: "purser.example", origins: &[ORIGIN] }
    }

    const PIN: Leg<'static> = Leg { credential_id: &[1, 2, 3, 4, 5, 6, 7, 8, 9], sign_count: 7, uv_method: "pin" };
    const PQ: Leg<'static> = Leg { credential_id: &[9, 8, 7, 6, 5, 4, 3, 2, 1], sign_count: 8, uv_method: "pin" };

    #[test]
    fn hashes_as_purser_does() {
        let h = terms_sha256(SAMPLE_TERMS);
        assert_eq!(hex(&h), SAMPLE_SHA256);
        let mut c = [0u8; 43];
        b64url_32(&approval_challenge(&h), &mut c);
        assert_eq!(core::str::from_utf8(&c).unwrap(), SAMPLE_CHALLENGE_B64U);
    }

    #[test]
    fn shows_the_terms_it_signs() {
        let cdj = client_data(SAMPLE_CHALLENGE_B64U, r#","other_keys_can_be_added_here":"ignored""#);
        let req = Request { rp_id: "purser.example", terms: SAMPLE_TERMS, client_data_json: cdj.as_bytes() };
        let checked = check(&req, &policy()).unwrap();
        let s = checked.screen().unwrap();
        assert_eq!(s.payee, "Demo Supplier GmbH");
        assert_eq!(s.account, "DE89 •••• •••• •••• ••30 00");
        assert_eq!(s.amount, "EUR 1,850.00");
        assert_eq!(s.amount_cents, 185_000);
        assert_eq!(s.payee_check, Some(display::PayeeCheck::Match));
        assert_eq!(s.fingerprint, "0f2b c96f 21a3 10d8");
        assert_eq!(s.hash_ends, "0f2bc96f...b266b1b5");
        assert!(s.marks.is_clean());
        let shown = checked.show(|_| true).unwrap();
        let confirmed = shown.confirm(UserAction { verified: true, pressed: true, ms_after_shown: 2400 }).unwrap();
        let signing = confirmed.messages(PIN, PQ).unwrap();
        let (a, b) = (signing.classical.message().to_vec(), signing.pq.message().to_vec());
        assert_eq!(&a[..32], Sha256::digest(b"purser.example").as_slice());
        assert_eq!((a[32], &a[33..37], &b[33..37]), (FLAGS_APPROVAL, &7u32.to_be_bytes()[..], &8u32.to_be_bytes()[..]));
        assert_eq!(&a[a.len() - 32..], Sha256::digest(cdj.as_bytes()).as_slice());
        // Both legs carry the same pair hash, of this client data, both ids and both counters.
        let cdh: [u8; 32] = Sha256::digest(cdj.as_bytes()).into();
        assert_eq!(signing.pair, pair_sha256(&cdh, PIN.credential_id, 7, PQ.credential_id, 8));
        let ad = |m: &[u8]| m[m.len() - 32 - 32..m.len() - 32].to_vec();
        assert_eq!((ad(&a), ad(&b)), (signing.pair.to_vec(), signing.pair.to_vec()));
    }

    #[test]
    fn the_pair_hash_names_both_legs_and_nothing_else() {
        // Computed independently with Node: createHash("sha256") over "purser.key-pair/v1" ‖ 0x00 ‖ 32 × 0x11 ‖
        // SHA-256(ids) ‖ 7 and 8 as 4 bytes big-endian.
        let cdh = [0x11u8; 32];
        let p = pair_sha256(&cdh, PIN.credential_id, 7, PQ.credential_id, 8);
        assert_eq!(hex(&p), "27b9fcfe19a1ba5d9f591a5097d5ba5441af871ff8f0f3ee0e510a4f3114146e");
        // Any other leg, counter or client data gives another pair: swapped roles, another counter, another
        // challenge, another device's key.
        assert_ne!(p, pair_sha256(&cdh, PQ.credential_id, 8, PIN.credential_id, 7));
        assert_ne!(p, pair_sha256(&cdh, PIN.credential_id, 7, PQ.credential_id, 9));
        assert_ne!(p, pair_sha256(&[0x12; 32], PIN.credential_id, 7, PQ.credential_id, 8));
        assert_ne!(p, pair_sha256(&cdh, PIN.credential_id, 7, &[9, 8, 7, 6, 5, 4, 3, 2, 0], 8));
    }

    #[test]
    fn refuses_terms_whose_hash_is_not_the_challenge() {
        // The challenge of other terms entirely (another proposal): the device recomputes and refuses.
        let other = approval_challenge(&terms_sha256(b"{}"));
        let mut c = [0u8; 43];
        b64url_32(&other, &mut c);
        let cdj = client_data(core::str::from_utf8(&c).unwrap(), "");
        let req = Request { rp_id: "purser.example", terms: SAMPLE_TERMS, client_data_json: cdj.as_bytes() };
        assert_eq!(check(&req, &policy()).err(), Some(ApprovalError::Challenge));
        // The raw terms hash as the challenge (no tag): refused too.
        b64url_32(&terms_sha256(SAMPLE_TERMS), &mut c);
        let cdj = client_data(core::str::from_utf8(&c).unwrap(), "");
        let req = Request { rp_id: "purser.example", terms: SAMPLE_TERMS, client_data_json: cdj.as_bytes() };
        assert_eq!(check(&req, &policy()).err(), Some(ApprovalError::Challenge));
    }

    #[test]
    fn refuses_one_cent_changed_after_the_screen() {
        // The browser was given the challenge of 1850.00; the host shows the device 1850.01.
        let changed = String::from_utf8(SAMPLE_TERMS.to_vec()).unwrap().replace("1850.00", "1850.01");
        let cdj = client_data(SAMPLE_CHALLENGE_B64U, "");
        let req = Request { rp_id: "purser.example", terms: changed.as_bytes(), client_data_json: cdj.as_bytes() };
        assert_eq!(check(&req, &policy()).err(), Some(ApprovalError::Challenge));
    }

    #[test]
    fn refuses_a_bidi_override_in_the_payee() {
        let forged = String::from_utf8(SAMPLE_TERMS.to_vec())
            .unwrap()
            .replace("Demo Supplier GmbH", "Demo \u{202E}HbmG reilppuS");
        let h = terms_sha256(forged.as_bytes());
        let mut c = [0u8; 43];
        b64url_32(&approval_challenge(&h), &mut c);
        let cdj = client_data(core::str::from_utf8(&c).unwrap(), "");
        let req = Request { rp_id: "purser.example", terms: forged.as_bytes(), client_data_json: cdj.as_bytes() };
        assert_eq!(
            check(&req, &policy()).err(),
            Some(ApprovalError::Display(DisplayError::Unsafe("payee", sanitize::Unsafe::Bidi)))
        );
    }

    #[test]
    fn refuses_what_it_cannot_bind_or_show() {
        let ok = client_data(SAMPLE_CHALLENGE_B64U, "");
        let run = |rp: &str, terms: &[u8], cdj: &str| {
            check(&Request { rp_id: rp, terms, client_data_json: cdj.as_bytes() }, &policy()).err()
        };
        assert_eq!(run("evil.example", SAMPLE_TERMS, &ok), Some(ApprovalError::RpId));
        assert_eq!(
            run("purser.example", SAMPLE_TERMS, &ok.replace("webauthn.get", "webauthn.create")),
            Some(ApprovalError::Type)
        );
        assert_eq!(
            run("purser.example", SAMPLE_TERMS, &ok.replace(ORIGIN, "https://purser.example.evil")),
            Some(ApprovalError::Origin)
        );
        assert_eq!(run("purser.example", SAMPLE_TERMS, &ok.replace("false", "true")), Some(ApprovalError::CrossOrigin));
        assert_eq!(
            run(
                "purser.example",
                SAMPLE_TERMS,
                &client_data(SAMPLE_CHALLENGE_B64U, r#","topOrigin":"https://x.example""#)
            ),
            Some(ApprovalError::CrossOrigin)
        );
        assert_eq!(
            run(
                "purser.example",
                SAMPLE_TERMS,
                &client_data(SAMPLE_CHALLENGE_B64U, r#","origin":"https://purser.example""#)
            ),
            Some(ApprovalError::ClientData)
        );
        // Not canonical (whitespace): the bytes shown must be the bytes hashed.
        let spaced = String::from_utf8(SAMPLE_TERMS.to_vec()).unwrap().replacen(":", ": ", 1);
        assert!(matches!(run("purser.example", spaced.as_bytes(), &ok), Some(ApprovalError::Display(_))));
        // A member the device does not know.
        let extra =
            String::from_utf8(SAMPLE_TERMS.to_vec()).unwrap().replace(r#""amount""#, r#""a_new_rule":"x","amount""#);
        assert_eq!(
            run("purser.example", extra.as_bytes(), &ok),
            Some(ApprovalError::Display(DisplayError::UnknownMember))
        );
    }

    #[test]
    fn refuses_a_press_it_did_not_ask_for() {
        let cdj = client_data(SAMPLE_CHALLENGE_B64U, "");
        let req = Request { rp_id: "purser.example", terms: SAMPLE_TERMS, client_data_json: cdj.as_bytes() };
        let shown = || check(&req, &policy()).unwrap().show(|_| true).ok().unwrap();
        assert_eq!(check(&req, &policy()).unwrap().show(|_| false).err().map(|_| ()), Some(()));
        assert_eq!(
            shown().confirm(UserAction { verified: false, pressed: true, ms_after_shown: 5000 }).err(),
            Some(ApprovalError::NotConfirmed)
        );
        assert_eq!(
            shown().confirm(UserAction { verified: true, pressed: false, ms_after_shown: 5000 }).err(),
            Some(ApprovalError::NotConfirmed)
        );
        assert_eq!(
            shown().confirm(UserAction { verified: true, pressed: true, ms_after_shown: 300 }).err(),
            Some(ApprovalError::TooFast)
        );
    }

    #[test]
    fn binds_only_its_own_two_keys() {
        // Purser's pqBindHash for these values, computed with Node (createHash("sha256") over the text).
        let spki = [0x11u8; 32];
        let h = bind_sha256(&[1, 2, 3, 4, 5, 6, 7, 8, 9], &[9, 8, 7, 6, 5, 4, 3, 2, 1], &spki);
        assert_eq!(hex(&h), "3e74e70885de384fe601539b419458e2bd1c99e8f11eb81788887b48ab042c29");
        let mut c = [0u8; 43];
        b64url_32(&approval_challenge(&h), &mut c);
        let cdj = client_data(core::str::from_utf8(&c).unwrap(), "");
        let req = |pq: &'static [u8]| BindRequest {
            rp_id: "purser.example",
            classical_id: &[1, 2, 3, 4, 5, 6, 7, 8, 9],
            pq_id: pq,
            pq_alg: webauthn::ML_DSA_87,
            pq_spki_sha256: spki,
            client_data_json: cdj.as_bytes(),
        };
        let ok = check_binding(&req(&[9, 8, 7, 6, 5, 4, 3, 2, 1]), &policy()).unwrap();
        match ok.view() {
            View::Binding(b) => assert_eq!((b.classical_id.as_str(), b.pq_id.as_str()), ("AQIDBAUG", "CQgHBgUE")),
            View::Payment(_) => panic!("a binding"),
        }
        // Another leg id (a key the host made elsewhere): another hash, refused.
        assert_eq!(check_binding(&req(&[9, 9, 9]), &policy()).err(), Some(ApprovalError::Challenge));
    }
}

#[cfg(kani)]
#[path = "proofs/approval.rs"]
mod proofs;
