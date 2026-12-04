//! The approval ceremony on the device, as types: terms are checked and bound to the browser's clientDataJSON
//! ([`check`]), drawn ([`Checked::show`]), confirmed by a touch and a press after the screen was up long enough to
//! read ([`Shown::confirm`]), and only then signed, once per leg ([`Confirmed::sign_both`]).
//!
//! Each step consumes the one before, and [`Confirmed`] has no public constructor, so firmware built on this crate
//! cannot sign an approval it has not shown:
//!
//! ```compile_fail
//! use purser_key_core::approval::Confirmed;
//! let c = Confirmed { message: [0u8; 69] }; // private: only Shown::confirm makes one
//! ```
//!
//! What is signed is a standard WebAuthn assertion (authenticatorData ‖ SHA-256(clientDataJSON), W3C WebAuthn
//! Level 3 section 7.2), so Purser's server verifies the classical leg (ES256) and the ML-DSA leg (RFC 9964) exactly
//! as it verifies any passkey (src/passkey/webauthn.ts, src/passkey/mlDsa.ts).

use sha2::{Digest, Sha256};

use crate::display::{self, DisplayError, Screen};
use crate::jcs::{self, JcsError, Member};

/// The tag of an approval's challenge (src/lib/challengeDomain.ts).
pub const APPROVE_TAG: &[u8] = b"purser/approve/v1";
/// How long the screen must have been up before a press counts, in milliseconds: a press already under way when
/// the screen changed is not a confirmation of the new screen.
pub const MIN_READ_MS: u32 = 1500;
/// authenticatorData flags of an approval: UP (bit 0) and UV (bit 2); never AT, ED, BE or BS.
pub const FLAGS_UP_UV: u8 = 0x05;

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
    /// clientDataJSON.challenge is not SHA-256("purser/approve/v1" ‖ terms_sha256) of the terms shown.
    Challenge,
    /// clientDataJSON.origin is not one of the device's allowed Purser origins.
    Origin,
    /// The request came from a cross-origin frame (crossOrigin true, or a topOrigin).
    CrossOrigin,
    /// The display driver did not confirm the screen was drawn.
    NotShown,
    /// No fingerprint match, or no press.
    NotConfirmed,
    /// The press came before the screen had been up [`MIN_READ_MS`].
    TooFast,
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

/// SHA-256 of the canonical terms bytes: Purser's terms_sha256.
pub fn terms_sha256(canonical_terms: &[u8]) -> [u8; 32] {
    Sha256::digest(canonical_terms).into()
}

/// The approval challenge: SHA-256("purser/approve/v1" ‖ the 32 bytes of terms_sha256).
pub fn approval_challenge(terms_sha256: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(APPROVE_TAG);
    h.update(terms_sha256);
    h.finalize().into()
}

/// base64url without padding of 32 bytes (43 characters), as WebAuthn writes a challenge in clientDataJSON.
pub fn b64url_32(bytes: &[u8; 32], out: &mut [u8; 43]) {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut o = 0;
    for chunk in bytes.chunks(3) {
        let n = match chunk.len() {
            3 => (u32::from(chunk[0]) << 16) | (u32::from(chunk[1]) << 8) | u32::from(chunk[2]),
            _ => (u32::from(chunk[0]) << 16) | (u32::from(chunk[1]) << 8),
        };
        let chars = if chunk.len() == 3 { 4 } else { 3 };
        for k in 0..chars {
            out[o] = A[((n >> (18 - 6 * k)) & 63) as usize];
            o += 1;
        }
    }
}

/// What the device is configured for: the Purser relying party its approval credentials belong to, and the
/// origins it accepts in clientDataJSON.
pub struct Policy<'p> {
    /// The RP ID of the approval credentials.
    pub rp_id: &'p str,
    /// Exact origins (scheme, host and port), e.g. `https://kit11.example`.
    pub origins: &'p [&'p str],
}

/// An approval request as the host hands it over the Purser channel (docs/03-protocol.md).
pub struct Request<'a> {
    /// The RP ID the request is for.
    pub rp_id: &'a str,
    /// The canonical terms (RFC 8785 JSON).
    pub terms: &'a [u8],
    /// The browser's clientDataJSON, whose SHA-256 the assertion signs.
    pub client_data_json: &'a [u8],
}

fn check_client_data(cdj: &[u8], challenge: &[u8; 32], origins: &[&str]) -> Result<(), ApprovalError> {
    let mut want = [0u8; 43];
    b64url_32(challenge, &mut want);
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
        Some(Member::Text(c)) if c.as_bytes() == want.as_slice() => {}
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

/// Terms checked and bound to the request; not yet shown.
pub struct Checked<'a> {
    screen: Screen<'a>,
    terms_sha256: [u8; 32],
    message: [u8; 69],
}

/// Checks a request against the device's policy: the RP, the terms (canonical, renderable), and that clientDataJSON
/// carries exactly the challenge of these terms, for an allowed origin, not cross-origin.
pub fn check<'a>(req: &Request<'a>, policy: &Policy<'_>) -> Result<Checked<'a>, ApprovalError> {
    if req.rp_id != policy.rp_id {
        return Err(ApprovalError::RpId);
    }
    let hash = terms_sha256(req.terms);
    let screen = display::screen_for(req.terms, &hash)?;
    check_client_data(req.client_data_json, &approval_challenge(&hash), policy.origins)?;
    // authenticatorData without the counter (filled per credential at signing) ‖ SHA-256(clientDataJSON).
    let mut message = [0u8; 69];
    message[..32].copy_from_slice(&Sha256::digest(req.rp_id.as_bytes()));
    message[32] = FLAGS_UP_UV;
    message[37..].copy_from_slice(&Sha256::digest(req.client_data_json));
    Ok(Checked { screen, terms_sha256: hash, message })
}

impl<'a> Checked<'a> {
    /// The screen to draw.
    pub fn screen(&self) -> &Screen<'a> {
        &self.screen
    }

    /// terms_sha256 of the request.
    pub fn terms_sha256(&self) -> &[u8; 32] {
        &self.terms_sha256
    }

    /// Draws the screen with `draw`, which returns true once the panel shows it (an e-paper refresh completed).
    pub fn show(self, draw: impl FnOnce(&Screen<'a>) -> bool) -> Result<Shown<'a>, ApprovalError> {
        if draw(&self.screen) {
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

/// What the person did, as the secure side of the device read it from the sensor and the switch.
pub struct UserAction {
    /// The fingerprint sensor matched an enrolled finger (or the PIN was verified, [`crate::pin`]).
    pub verified: bool,
    /// The confirm button was pressed and released while the finger was on the sensor.
    pub pressed: bool,
    /// Milliseconds between the end of the screen refresh and the press.
    pub ms_after_shown: u32,
}

impl<'a> Shown<'a> {
    /// The person's confirmation of the screen on the panel.
    pub fn confirm(self, action: UserAction) -> Result<Confirmed, ApprovalError> {
        if !(action.verified && action.pressed) {
            return Err(ApprovalError::NotConfirmed);
        }
        if action.ms_after_shown < MIN_READ_MS {
            return Err(ApprovalError::TooFast);
        }
        Ok(Confirmed { message: self.checked.message })
    }
}

/// A confirmed approval: good for exactly one signature per leg.
pub struct Confirmed {
    message: [u8; 69],
}

/// What the classical and the post-quantum signer each sign: authenticatorData (rpIdHash ‖ flags ‖ signCount) ‖
/// SHA-256(clientDataJSON).
pub type Message = [u8; 69];

impl Confirmed {
    /// Signs once with each leg, each credential with its own signature counter, and is used up.
    pub fn sign_both<A, B>(
        self,
        classical_count: u32,
        classical: impl FnOnce(&Message) -> A,
        pq_count: u32,
        pq: impl FnOnce(&Message) -> B,
    ) -> (A, B) {
        let mut m1 = self.message;
        m1[33..37].copy_from_slice(&classical_count.to_be_bytes());
        let mut m2 = self.message;
        m2[33..37].copy_from_slice(&pq_count.to_be_bytes());
        (classical(&m1), pq(&m2))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::format;
    use std::string::String;

    /// Fictional test terms (test money only): the payee, invoice and IBAN are examples, not accounts.
    pub const SAMPLE_TERMS: &[u8] = br#"{"amount":"1850.00","currency":"EUR","expires_at":"2026-12-04T18:00:00Z","iban":"DE89370400440532013000","invoice_no":"DS-2026-0042","kind":"invoice_payment","payee":"Demo Supplier GmbH","payee_check":{"checked_at":"2026-12-04T09:00:00Z","provider_ref":"vop-test-0042","result":"match"},"proposal_id":"P-0042","schema":"kit11.approval-terms/v2"}"#;
    /// terms_sha256 and the approval challenge of SAMPLE_TERMS, computed independently with Node's crypto
    /// (createHash("sha256") over the same bytes, then over "purser/approve/v1" ‖ the 32 bytes).
    const SAMPLE_SHA256: &str = "0f2bc96f21a310d8d27f2be0eb9214cc3939e84df2cd61f0fcfc80f5b266b1b5";
    const SAMPLE_CHALLENGE_B64U: &str = "TGJd3eDDcEF15qrXeBtiCQ0d53aqetty3lIXoChu1dw";
    const ORIGIN: &str = "https://purser.example";

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    fn client_data(challenge: &str, extra: &str) -> String {
        format!(r#"{{"type":"webauthn.get","challenge":"{challenge}","origin":"{ORIGIN}","crossOrigin":false{extra}}}"#)
    }

    fn policy() -> Policy<'static> {
        Policy { rp_id: "purser.example", origins: &[ORIGIN] }
    }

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
        let s = checked.screen();
        assert_eq!(s.payee, "Demo Supplier GmbH");
        assert_eq!(s.account, "DE89 •••• •••• •••• ••30 00");
        assert_eq!(s.amount, "EUR 1,850.00");
        assert_eq!(s.amount_cents, 185_000);
        assert_eq!(s.payee_check, Some(display::PayeeCheck::Match));
        assert_eq!(s.fingerprint, "0f2b c96f 21a3 10d8");
        let shown = checked.show(|_| true).unwrap();
        let confirmed = shown.confirm(UserAction { verified: true, pressed: true, ms_after_shown: 2400 }).unwrap();
        let (a, b) = confirmed.sign_both(7, |m| *m, 3, |m| *m);
        assert_eq!(&a[..32], Sha256::digest(b"purser.example").as_slice());
        assert_eq!((a[32], &a[33..37], &b[33..37]), (FLAGS_UP_UV, &7u32.to_be_bytes()[..], &3u32.to_be_bytes()[..]));
        assert_eq!(&a[37..], Sha256::digest(cdj.as_bytes()).as_slice());
    }

    #[test]
    fn refuses_one_cent_changed_after_the_screen() {
        // The browser was given the challenge of 1850.00; the host shows the device 1850.01.
        let changed = std::string::String::from_utf8(SAMPLE_TERMS.to_vec()).unwrap().replace("1850.00", "1850.01");
        let cdj = client_data(SAMPLE_CHALLENGE_B64U, "");
        let req = Request { rp_id: "purser.example", terms: changed.as_bytes(), client_data_json: cdj.as_bytes() };
        assert_eq!(check(&req, &policy()).err(), Some(ApprovalError::Challenge));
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
        let spaced = std::string::String::from_utf8(SAMPLE_TERMS.to_vec()).unwrap().replacen(":", ": ", 1);
        assert!(matches!(run("purser.example", spaced.as_bytes(), &ok), Some(ApprovalError::Display(_))));
        // A member the device does not know.
        let extra = std::string::String::from_utf8(SAMPLE_TERMS.to_vec())
            .unwrap()
            .replace(r#""amount""#, r#""a_new_rule":"x","amount""#);
        assert_eq!(
            run("purser.example", extra.as_bytes(), &ok),
            Some(ApprovalError::Display(DisplayError::UnknownMember))
        );
    }

    #[test]
    fn refuses_a_press_it_did_not_ask_for() {
        let cdj = client_data(SAMPLE_CHALLENGE_B64U, "");
        let req = Request { rp_id: "purser.example", terms: SAMPLE_TERMS, client_data_json: cdj.as_bytes() };
        let shown = || check(&req, &policy()).unwrap().show(|_| true).unwrap();
        assert_eq!(check(&req, &policy()).unwrap().show(|_| false).err(), Some(ApprovalError::NotShown));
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
}
