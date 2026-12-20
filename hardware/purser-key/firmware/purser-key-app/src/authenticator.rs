//! The authenticator: CTAP2-style commands (a command byte, then CBOR; an answer is a status byte, then CBOR).
//!
//! | Command | What it does |
//! |---|---|
//! | `getInfo` (0x04) | Versions, the `purser` extension, the AAGUID, options, max message size 7609, algorithms -50, -49, -7 |
//! | `makeCredential` (0x01) | A new key, made inside the device (Trussed): ES256, ML-DSA-65 or ML-DSA-87, in the RP's order of preference. Extension `purser-approval: true` makes an **approval** credential, which never signs a bare clientDataHash. Attestation "none", or "packed" self attestation for ES256 when the host lists it first in attestationFormatsPreference (0x0B); COSE EC2 or AKP (RFC 9964). Each credential gets its own signature counter, starting at 0 |
//! | `getAssertion` (0x02) | Standard path: login credentials only. Purser path (extension `purser`): the device takes the canonical `terms` (or a `bind` of its own ML-DSA key) and the full `clientDataJSON`, checks SHA-256(clientDataJSON) = clientDataHash, recomputes terms_sha256 from the terms it will draw, refuses unless the challenge is SHA-256("purser/approve/v1" ‖ it), draws, waits for the press, and signs with **both** legs (the ES256 credential on the allow list, the ML-DSA credential named in the extension), each with its own credential's counter, and each carrying the pair hash of both (`purser-pair`: the client data hash, both credential ids, both counters) in its signed authenticator data |
//! | `clientPIN` (0x06) | getPinRetries (0x01), setPIN (0x03), getPinToken (0x05); see below |
//!
//! The PIN: the device stores SHA-256(PIN) and an 8-try counter spent before each compare (`purser_key_core::pin`).
//! A PIN token is 32 random bytes, good for **one** makeCredential or getAssertion, proved by pinUvAuthParam =
//! HMAC-SHA-256(token, clientDataHash) (PIN/UV auth protocol 2's MAC). **Emulator simplification**: the PIN and the
//! token cross the local pipe in clear (`newPin`, key 0x05; `pinHash`, key 0x06), without protocol 2's ECDH key
//! agreement and AES; the product runs protocol 2 or verifies the person on its fingerprint sensor.
//!
//! Every signature of an approval credential carries UP, UV and `purser-uv: "pin"` in its authenticator data; the
//! server's pqLegGuard counts a PIN only where the company allows it (pq_policy pin_fallback).

use purser_key_core::approval::{self, ApprovalError, BindRequest, Leg, Policy, Request, UserAction};
use purser_key_core::cbor::{CborError, Item, Reader, Writer};
use purser_key_core::counter;
use purser_key_core::display::{DisplayError, Line};
use purser_key_core::render::{Footer, Page};
use purser_key_core::webauthn::{self, AssertionMessage, Attested, ES256, ML_DSA_65, ML_DSA_87};
use purser_key_core::{pin, sanitize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use trussed_core::mechanisms::P256;
use trussed_core::types::{KeyId, KeySerialization, Location, Message, SignatureSerialization};
use trussed_core::{CryptoClient, FilesystemClient};
use zeroize::Zeroize;

use crate::ctap::*;
use crate::ext::{MlDsaClient, CHUNK};
use crate::hmac::hmac_sha256;
use crate::panel::{Panel, Press};
use crate::state::{self, tcall, Class, Credential, CRED_ID_LEN};

/// The largest message (CTAP 2.2 section 11.2.4: a CTAPHID message holds at most 7609 bytes).
pub const MAX_MSG: usize = 7609;
/// What purser-uv says for a PIN-verified person.
pub const UV_PIN: &str = "pin";
/// The extension that carries the terms.
pub const PURSER_EXT: &str = "purser";
/// The makeCredential extension that makes an approval credential.
pub const APPROVAL_EXT: &str = "purser-approval";

/// Every algorithm the app can make keys for, in its order of preference: ML-DSA-87, ML-DSA-65, ES256.
pub const ALL_ALGORITHMS: &[i32] = &[ML_DSA_87, ML_DSA_65, ES256];

/// How the device is set up.
pub struct Config<'c> {
    /// The COSE algorithms it makes keys for, in its order of preference (getInfo): a subset of
    /// [`ALL_ALGORITHMS`]. A board whose RAM cannot hold ML-DSA-87 signing leaves -50 out (the Solo 2 runner), and a
    /// makeCredential that asks only for an algorithm not here is refused (CTAP2_ERR_UNSUPPORTED_ALGORITHM).
    pub algorithms: &'c [i32],
    /// The AAGUID it reports.
    pub aaguid: [u8; 16],
    /// The Purser RP its approval credentials belong to.
    pub rp_id: &'c str,
    /// The origins it accepts in clientDataJSON.
    pub origins: &'c [&'c str],
    /// How long it waits for a press.
    pub press_timeout_ms: u32,
}

/// The authenticator: a Trussed client, the panel, the configuration, and at most one PIN token.
pub struct Authenticator<'c, C, P> {
    client: C,
    panel: P,
    cfg: Config<'c>,
    token: Option<[u8; 32]>,
}

type Answer = Result<usize, u8>;

fn cbor(e: CborError) -> u8 {
    match e {
        CborError::Type => ERR_CBOR_UNEXPECTED_TYPE,
        CborError::Full => ERR_OTHER,
        _ => ERR_INVALID_CBOR,
    }
}

fn need<'a>(m: &Item<'a>, k: i128) -> Result<Item<'a>, u8> {
    m.get_int(k).map_err(cbor)?.ok_or(ERR_MISSING_PARAMETER)
}

fn hash32(b: &[u8]) -> Result<[u8; 32], u8> {
    b.try_into().map_err(|_| ERR_INVALID_PARAMETER)
}

/// The attestation statement a new credential comes with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Format {
    /// "none": the default; nothing is claimed about the key or the device.
    None,
    /// "packed" self attestation: the new ES256 key signs its own authenticatorData ‖ clientDataHash.
    PackedSelf,
}

impl Format {
    fn name(self) -> &'static str {
        match self {
            Format::None => "none",
            Format::PackedSelf => "packed",
        }
    }
}

/// The format of makeCredential's attestationFormatsPreference (0x0B, CTAP 2.2): the first in the host's list this
/// device gives for `alg`. "packed" (self attestation) for ES256 only: an ML-DSA key's authenticatorData (about
/// 2 KB) does not fit a Trussed message (1 KB), and its possession is proven when the two keys are bound. Without a
/// list, or with no format here in it, "none".
fn attestation_format(pref: Option<Item<'_>>, alg: i32) -> Result<Format, CborError> {
    let Some(pref) = pref else { return Ok(Format::None) };
    let mut chosen = None;
    pref.each(|f| {
        let f = f.as_text()?;
        if chosen.is_none() {
            chosen = match f {
                "packed" if alg == ES256 => Some(Format::PackedSelf),
                "none" => Some(Format::None),
                _ => None,
            };
        }
        Ok(())
    })?;
    Ok(chosen.unwrap_or(Format::None))
}

/// The status of an approval refusal, and what the screen says.
fn refusal(e: ApprovalError) -> (u8, Line<96>) {
    use core::fmt::Write;
    let mut l = Line::<96>::new();
    let code = match e {
        ApprovalError::Challenge => {
            let _ = l.write_str("The request is not for the terms on this screen.");
            ERR_PURSER_CHALLENGE
        }
        ApprovalError::Display(DisplayError::Unsafe(field, u)) => {
            let what = match u {
                sanitize::Unsafe::Bidi => "a text-direction control",
                sanitize::Unsafe::Control => "a control character",
                sanitize::Unsafe::Invisible => "an invisible character",
            };
            let _ = write!(l, "The {field} holds {what}.");
            ERR_PURSER_UNSAFE_TEXT
        }
        ApprovalError::Display(_) => {
            let _ = l.write_str("These terms cannot be shown in full.");
            ERR_PURSER_CANNOT_SHOW
        }
        ApprovalError::RpId => {
            let _ = l.write_str("Not this key's Purser account.");
            ERR_PURSER_RP
        }
        ApprovalError::ClientData | ApprovalError::Type | ApprovalError::Origin | ApprovalError::CrossOrigin => {
            let _ = l.write_str("Not a Purser page asking.");
            ERR_PURSER_CLIENT_DATA
        }
        ApprovalError::TooFast => {
            let _ = l.write_str("Pressed too soon: read the screen, then press.");
            ERR_PURSER_TOO_FAST
        }
        ApprovalError::NotConfirmed => {
            let _ = l.write_str("Not confirmed.");
            ERR_OPERATION_DENIED
        }
        ApprovalError::NotShown | ApprovalError::Encoding => {
            let _ = l.write_str("The screen could not be drawn.");
            ERR_OTHER
        }
    };
    (code, l)
}

impl<'c, C, P> Authenticator<'c, C, P>
where
    C: CryptoClient + FilesystemClient + P256 + MlDsaClient,
    P: Panel,
{
    /// The authenticator, showing its idle screen.
    pub fn new(client: C, panel: P, cfg: Config<'c>) -> Self {
        let mut a = Self::new_without_idle(client, panel, cfg);
        a.idle();
        a
    }

    /// The authenticator, without touching storage or the panel. For a runner built at start-up, before its
    /// Trussed service can answer: on the Solo 2 the service runs in an interrupt that cannot preempt RTIC's
    /// `init`, so the idle screen's counter read there would wait forever (the key starts with USB attached but
    /// never answers the host). Nothing is drawn until the first command.
    pub fn new_without_idle(client: C, panel: P, cfg: Config<'c>) -> Self {
        Authenticator { client, panel, cfg, token: None }
    }

    /// The panel (for the runner).
    pub fn panel(&mut self) -> &mut P {
        &mut self.panel
    }

    /// Draws the idle screen.
    pub fn idle(&mut self) {
        let n = state::counter_value(&mut self.client);
        self.panel.show(&Page::Idle { counter: n }, Footer::Idle);
    }

    /// Handles one command; writes the status byte and the CBOR answer into `out`; returns the answer's length.
    pub fn call(&mut self, request: &[u8], out: &mut [u8]) -> usize {
        if out.is_empty() {
            return 0;
        }
        let (cmd, body) = match request.split_first() {
            Some((c, b)) => (*c, b),
            None => {
                out[0] = ERR_INVALID_COMMAND;
                return 1;
            }
        };
        let (status, rest) = out.split_at_mut(1);
        let r = match cmd {
            GET_INFO => self.get_info(rest),
            MAKE_CREDENTIAL => self.make_credential(body, rest),
            GET_ASSERTION => self.get_assertion(body, rest),
            CLIENT_PIN => self.client_pin(body, rest),
            _ => Err(ERR_INVALID_COMMAND),
        };
        match r {
            Ok(n) => {
                status[0] = OK;
                1 + n
            }
            Err(code) => {
                status[0] = code;
                1
            }
        }
    }

    fn get_info(&mut self, out: &mut [u8]) -> Answer {
        let pin_set = state::pin_hash(&mut self.client).is_some();
        let mut w = Writer::new(out);
        w.map(7);
        w.int(1).array(1).text("FIDO_2_1");
        w.int(2).array(2).text(PURSER_EXT).text(APPROVAL_EXT);
        w.int(3).bytes(&self.cfg.aaguid);
        w.int(4).map(3).text("rk").bool(false).text("up").bool(true).text("clientPin").bool(pin_set);
        w.int(5).uint(MAX_MSG as u64);
        w.int(6).array(1).uint(2);
        let algs = || self.cfg.algorithms.iter().copied().filter(|a| ALL_ALGORITHMS.contains(a));
        w.int(10).array(algs().count());
        for alg in algs() {
            w.map(2).text("alg").int(i64::from(alg)).text("type").text("public-key");
        }
        w.finish().map_err(cbor)
    }

    /// Checks pinUvAuthParam against the one PIN token, which is used up whatever the outcome.
    fn take_uv(&mut self, param: Option<Item<'_>>, cdh: &[u8; 32]) -> Result<bool, u8> {
        let Some(param) = param else { return Ok(false) };
        let param = param.as_bytes().map_err(cbor)?;
        let Some(mut token) = self.token.take() else { return Err(ERR_PIN_AUTH_INVALID) };
        let mut mac = hmac_sha256(&token, cdh);
        token.zeroize();
        let ok = param.len() == 32 && bool::from(mac.as_slice().ct_eq(param));
        mac.zeroize();
        if ok {
            Ok(true)
        } else {
            Err(ERR_PIN_AUTH_INVALID)
        }
    }

    fn refuse(&mut self, e: ApprovalError) -> u8 {
        let (code, reason) = refusal(e);
        self.panel.show(&Page::Refused { reason: reason.as_str() }, Footer::Refused);
        code
    }

    fn refuse_with(&mut self, code: u8, reason: &str) -> u8 {
        self.panel.show(&Page::Refused { reason }, Footer::Refused);
        code
    }

    /// Waits for the press; on no, redraws `page` with the "not confirmed" footer.
    fn press(&mut self, page: &Page<'_, '_>) -> Result<u32, u8> {
        match self.panel.wait_for_press(self.cfg.press_timeout_ms) {
            Press::Pressed { ms_after_shown } => Ok(ms_after_shown),
            Press::Cancelled => {
                self.panel.show(page, Footer::Cancelled);
                Err(ERR_OPERATION_DENIED)
            }
            Press::TimedOut => {
                self.panel.show(page, Footer::Cancelled);
                Err(ERR_USER_ACTION_TIMEOUT)
            }
        }
    }

    fn read_mldsa_buffer(&mut self, len: usize, out: &mut [u8]) -> Result<(), u8> {
        if len > out.len() {
            return Err(ERR_OTHER);
        }
        let mut off = 0;
        while off < len {
            let chunk = tcall!(self.client.mldsa_read(off as u16)).map_err(|_| ERR_OTHER)?.data;
            if chunk.is_empty() || off + chunk.len() > len {
                return Err(ERR_OTHER);
            }
            out[off..off + chunk.len()].copy_from_slice(&chunk);
            off += chunk.len().min(CHUNK);
        }
        Ok(())
    }

    /// The ML-DSA public key of a stored credential into `pk`; its length.
    fn mldsa_public_key(&mut self, key: KeyId, pk: &mut [u8]) -> Result<usize, u8> {
        let r = tcall!(self.client.mldsa_public_key(key)).map_err(|_| ERR_OTHER)?;
        let len = usize::from(r.len);
        self.read_mldsa_buffer(len, pk)?;
        Ok(len)
    }

    /// Signs with a credential's key: DER ECDSA for ES256, ML-DSA for -49 and -50. Returns the signature's length.
    fn sign(&mut self, cred: &Credential, m: &AssertionMessage, sig: &mut [u8]) -> Result<usize, u8> {
        match cred.alg {
            ES256 => {
                let s = tcall!(self.client.sign_p256(cred.key, m.message(), SignatureSerialization::Asn1Der))
                    .map_err(|_| ERR_OTHER)?
                    .signature;
                sig.get_mut(..s.len()).ok_or(ERR_OTHER)?.copy_from_slice(&s);
                Ok(s.len())
            }
            ML_DSA_65 | ML_DSA_87 => {
                let msg = Message::try_from(m.message()).map_err(|_| ERR_OTHER)?;
                let r = tcall!(self.client.mldsa_sign(cred.key, msg)).map_err(|_| ERR_OTHER)?;
                let len = usize::from(r.len);
                if r.alg != cred.alg || Some(len) != webauthn::ml_dsa_signature_len(cred.alg) {
                    return Err(ERR_OTHER);
                }
                self.read_mldsa_buffer(len, sig)?;
                Ok(len)
            }
            _ => Err(ERR_UNSUPPORTED_ALGORITHM),
        }
    }

    // makeCredential and getAssertion are not inlined into `call`, so their buffers (a new key's authenticatorData,
    // public key and self attestation; an approval's two signatures) are never on the stack together: the Solo 2's
    // RAM budget (targets/solo2/README.md, stack-budget.py).
    #[inline(never)]
    fn make_credential(&mut self, body: &[u8], out: &mut [u8]) -> Answer {
        let m = Reader::new(body).only().map_err(cbor)?;
        let cdh = hash32(need(&m, 1)?.as_bytes().map_err(cbor)?)?;
        let rp_id = need(&m, 2)?.get_text("id").map_err(cbor)?.ok_or(ERR_MISSING_PARAMETER)?.as_text().map_err(cbor)?;
        if !matches!(need(&m, 3)?, Item::Map(..)) {
            return Err(ERR_CBOR_UNEXPECTED_TYPE);
        }
        let mut alg = None;
        let offered = self.cfg.algorithms;
        need(&m, 4)?
            .each(|p| {
                let a = p.get_text("alg")?.ok_or(CborError::Type)?.as_int()?;
                let t = p.get_text("type")?.ok_or(CborError::Type)?.as_text()?;
                if alg.is_none()
                    && t == "public-key"
                    && ALL_ALGORITHMS.iter().any(|&x| i128::from(x) == a && offered.contains(&x))
                {
                    alg = Some(a as i32);
                }
                Ok(())
            })
            .map_err(cbor)?;
        let alg = alg.ok_or(ERR_UNSUPPORTED_ALGORITHM)?;
        let approval = match m.get_int(6).map_err(cbor)? {
            Some(ext) => ext
                .get_text(APPROVAL_EXT)
                .map_err(cbor)?
                .map(|v| v.as_bool())
                .transpose()
                .map_err(cbor)?
                .unwrap_or(false),
            None => false,
        };
        if sanitize::check(rp_id).is_err() || rp_id.len() > 253 {
            return Err(self.refuse_with(ERR_INVALID_PARAMETER, "The RP ID cannot be shown."));
        }
        if approval && rp_id != self.cfg.rp_id {
            return Err(self.refuse_with(ERR_PURSER_RP, "Approval keys are only for this key's Purser account."));
        }
        let pin_set = state::pin_hash(&mut self.client).is_some();
        let uv = self.take_uv(m.get_int(8).map_err(cbor)?, &cdh)?;
        if pin_set && !uv {
            return Err(ERR_PUAT_REQUIRED);
        }
        if approval && !pin_set {
            return Err(ERR_PIN_NOT_SET);
        }
        let page = Page::NewKey { rp_id, alg, approval };
        if !self.panel.show(&page, if uv { Footer::PressToSign } else { Footer::PressToConfirm }) {
            return Err(ERR_OTHER);
        }
        self.press(&page)?;

        // The key is made inside Trussed; the app only ever holds its id and public key.
        let mut pk = [0u8; webauthn::MAX_ML_DSA_PUBLIC_KEY];
        let (key, pk_len) = match alg {
            ES256 => {
                let key = tcall!(self.client.generate_p256_private_key(Location::Internal)).map_err(|_| ERR_OTHER)?.key;
                let public =
                    tcall!(self.client.derive_p256_public_key(key, Location::Volatile)).map_err(|_| ERR_OTHER)?.key;
                let raw =
                    tcall!(self.client.serialize_p256_key(public, KeySerialization::Raw)).map_err(|_| ERR_OTHER)?;
                let _ = tcall!(self.client.delete(public));
                let raw = raw.serialized_key;
                if raw.len() != 64 {
                    return Err(ERR_OTHER);
                }
                pk[..64].copy_from_slice(&raw);
                (key, 64)
            }
            _ => {
                let r = tcall!(self.client.mldsa_generate(alg)).map_err(|_| ERR_OTHER)?;
                let len = usize::from(r.len);
                self.read_mldsa_buffer(len, &mut pk)?;
                (r.key, len)
            }
        };
        let rnd = tcall!(self.client.random_bytes(CRED_ID_LEN)).map_err(|_| ERR_OTHER)?.bytes;
        let mut id = [0u8; CRED_ID_LEN];
        id.copy_from_slice(rnd.get(..CRED_ID_LEN).ok_or(ERR_OTHER)?);
        let cred = Credential {
            id,
            class: if approval { Class::Approval } else { Class::Login },
            alg,
            key,
            rp_id_hash: Sha256::digest(rp_id.as_bytes()).into(),
        };
        // Its counter starts at 0, written before the credential exists, so it never inherits another's value.
        state::new_counter(&mut self.client, &id).map_err(|_| ERR_KEY_STORE_FULL)?;
        state::store_credential(&mut self.client, &cred).map_err(|_| ERR_KEY_STORE_FULL)?;

        let mut ad = [0u8; 2800];
        let mut aw = Writer::new(&mut ad);
        let attested = Attested { aaguid: &self.cfg.aaguid, credential_id: &id, alg, public_key: &pk[..pk_len] };
        webauthn::authenticator_data(&mut aw, &cred.rp_id_hash, true, uv.then_some(UV_PIN), None, 0, Some(&attested))
            .map_err(cbor)?;
        let ad_len = aw.finish().map_err(cbor)?;
        let fmt = attestation_format(m.get_int(0x0B).map_err(cbor)?, alg).map_err(cbor)?;
        let mut sig = [0u8; 80];
        let sig_len = match fmt {
            Format::PackedSelf => {
                // Self attestation (WebAuthn section 8.2, packed, no x5c): the new key signs authenticatorData ‖
                // clientDataHash. It proves the key was made here and signs; it says nothing about which device
                // made it (no attestation key: the product's sits in the secure element).
                let mut msg = [0u8; 512];
                let total = ad_len + 32;
                let buf = msg.get_mut(..total).ok_or(ERR_OTHER)?;
                buf[..ad_len].copy_from_slice(&ad[..ad_len]);
                buf[ad_len..].copy_from_slice(&cdh);
                let s = tcall!(self.client.sign_p256(key, buf, SignatureSerialization::Asn1Der))
                    .map_err(|_| ERR_OTHER)?
                    .signature;
                sig.get_mut(..s.len()).ok_or(ERR_OTHER)?.copy_from_slice(&s);
                s.len()
            }
            Format::None => 0,
        };
        let mut w = Writer::new(out);
        w.map(3).int(1).text(fmt.name()).int(2).bytes(&ad[..ad_len]).int(3);
        match fmt {
            Format::PackedSelf => {
                w.map(2).text("alg").int(i64::from(alg)).text("sig").bytes(&sig[..sig_len]);
            }
            Format::None => {
                w.map(0);
            }
        }
        let n = w.finish().map_err(cbor)?;
        self.idle();
        Ok(n)
    }

    #[inline(never)]
    fn get_assertion(&mut self, body: &[u8], out: &mut [u8]) -> Answer {
        let m = Reader::new(body).only().map_err(cbor)?;
        let rp_id = need(&m, 1)?.as_text().map_err(cbor)?;
        let cdh = hash32(need(&m, 2)?.as_bytes().map_err(cbor)?)?;
        let rp_hash: [u8; 32] = Sha256::digest(rp_id.as_bytes()).into();
        let mut found: Option<Credential> = None;
        let client = &mut self.client;
        need(&m, 3)?
            .each(|d| {
                let id = d.get_text("id")?.ok_or(CborError::Type)?.as_bytes()?;
                if found.is_none() {
                    found = state::load_credential(client, id).filter(|c| bool::from(c.rp_id_hash.ct_eq(&rp_hash)));
                }
                Ok(())
            })
            .map_err(cbor)?;
        let cred = found.ok_or(ERR_NO_CREDENTIALS)?;
        if let Some(opts) = m.get_int(5).map_err(cbor)? {
            if opts.get_text("up").map_err(cbor)? == Some(Item::Bool(false)) {
                return Err(ERR_UNSUPPORTED_OPTION); // this device never signs without a press
            }
        }
        let purser = match m.get_int(4).map_err(cbor)? {
            Some(ext) => ext.get_text(PURSER_EXT).map_err(cbor)?,
            None => None,
        };
        match (cred.class, purser) {
            (Class::Approval, Some(p)) => self.approve(&m, rp_id, &cdh, &cred, &p, out),
            (Class::Approval, None) => {
                Err(self.refuse_with(ERR_PURSER_BLIND, "This key signs only terms it shows. Nothing was signed."))
            }
            (Class::Login, Some(_)) => Err(ERR_INVALID_PARAMETER),
            (Class::Login, None) => self.sign_in(&m, rp_id, &cdh, &cred, out),
        }
    }

    fn sign_in(&mut self, m: &Item<'_>, rp_id: &str, cdh: &[u8; 32], cred: &Credential, out: &mut [u8]) -> Answer {
        let uv = self.take_uv(m.get_int(6).map_err(cbor)?, cdh)?;
        let page = Page::SignIn { rp_id };
        if !self.panel.show(&page, Footer::PressToConfirm) {
            return Err(ERR_OTHER);
        }
        self.press(&page)?;
        let n = counter::next(&mut state::Counter::of(&mut self.client, &cred.id)).map_err(|_| ERR_PURSER_COUNTER)?;
        let msg = AssertionMessage::new(&cred.rp_id_hash, uv.then_some(UV_PIN), n, cdh).map_err(cbor)?;
        let mut sig = [0u8; webauthn::MAX_ML_DSA_SIGNATURE];
        let sig_len = self.sign(cred, &msg, &mut sig)?;
        state::count_signatures(&mut self.client, 1);
        self.panel.show(&page, Footer::Signed(n));
        let mut w = Writer::new(out);
        w.map(3).int(1).map(2).text("id").bytes(&cred.id).text("type").text("public-key");
        w.int(2).bytes(msg.authenticator_data()).int(3).bytes(&sig[..sig_len]);
        w.finish().map_err(cbor)
    }

    fn approve(
        &mut self,
        m: &Item<'_>,
        rp_id: &str,
        cdh: &[u8; 32],
        classical: &Credential,
        p: &Item<'_>,
        out: &mut [u8],
    ) -> Answer {
        let cdj = p.get_text("clientDataJSON").map_err(cbor)?.ok_or(ERR_MISSING_PARAMETER)?.as_bytes().map_err(cbor)?;
        let terms = p.get_text("terms").map_err(cbor)?.map(|t| t.as_bytes()).transpose().map_err(cbor)?;
        let bind = p.get_text("bind").map_err(cbor)?.map(|t| t.as_bytes()).transpose().map_err(cbor)?;
        let pq_id = match (terms, bind, p.get_text("pq").map_err(cbor)?) {
            (Some(_), None, Some(pq)) => pq.as_bytes().map_err(cbor)?,
            (None, Some(pq), None) => pq,
            _ => return Err(ERR_INVALID_PARAMETER),
        };
        // The browser's data is the data whose hash is signed.
        if !bool::from(Sha256::digest(cdj).as_slice().ct_eq(cdh)) {
            return Err(
                self.refuse_with(ERR_PURSER_CLIENT_DATA_HASH, "The browser's data is not what would be signed.")
            );
        }
        // Both legs: the ES256 passkey on the allow list and this device's ML-DSA key named by the host.
        let pq = state::load_credential(&mut self.client, pq_id)
            .filter(|c| c.class == Class::Approval && matches!(c.alg, ML_DSA_65 | ML_DSA_87))
            .filter(|c| bool::from(c.rp_id_hash.ct_eq(&classical.rp_id_hash)))
            .ok_or(ERR_NO_CREDENTIALS)?;
        if classical.alg != ES256 {
            return Err(ERR_INVALID_PARAMETER);
        }
        // A verified person: one PIN token, proved over this clientDataHash.
        if !self.take_uv(m.get_int(6).map_err(cbor)?, cdh)? {
            return Err(ERR_PUAT_REQUIRED);
        }
        let policy = Policy { rp_id: self.cfg.rp_id, origins: self.cfg.origins };
        let mut pk = [0u8; webauthn::MAX_ML_DSA_PUBLIC_KEY];
        let checked = match (terms, bind) {
            (Some(terms), _) => approval::check(&Request { rp_id, terms, client_data_json: cdj }, &policy),
            _ => {
                let n = self.mldsa_public_key(pq.key, &mut pk)?;
                let spki = webauthn::spki_sha256(pq.alg, &pk[..n]).ok_or(ERR_OTHER)?;
                approval::check_binding(
                    &BindRequest {
                        rp_id,
                        classical_id: &classical.id,
                        pq_id: &pq.id,
                        pq_alg: pq.alg,
                        pq_spki_sha256: spki,
                        client_data_json: cdj,
                    },
                    &policy,
                )
            }
        };
        let checked = checked.map_err(|e| self.refuse(e))?;
        let panel = &mut self.panel;
        let shown =
            checked.show(|v| panel.show(&Page::Approval(v), Footer::PressToSign)).map_err(|e| self.refuse(e))?;
        let ms = match self.panel.wait_for_press(self.cfg.press_timeout_ms) {
            Press::Pressed { ms_after_shown } => ms_after_shown,
            other => {
                self.panel.show(&Page::Approval(shown.view()), Footer::Cancelled);
                return Err(if other == Press::Cancelled { ERR_OPERATION_DENIED } else { ERR_USER_ACTION_TIMEOUT });
            }
        };
        let confirmed = shown
            .confirm(UserAction { verified: true, pressed: true, ms_after_shown: ms })
            .map_err(|e| self.refuse(e))?;
        // Each leg's own counter value is stored before it is used.
        let n1 =
            counter::next(&mut state::Counter::of(&mut self.client, &classical.id)).map_err(|_| ERR_PURSER_COUNTER)?;
        let n2 = counter::next(&mut state::Counter::of(&mut self.client, &pq.id)).map_err(|_| ERR_PURSER_COUNTER)?;
        // Both legs carry the pair hash of both (purser-pair): one approval, two signatures, neither usable alone.
        let signing = confirmed
            .messages(
                Leg { credential_id: &classical.id, sign_count: n1, uv_method: UV_PIN },
                Leg { credential_id: &pq.id, sign_count: n2, uv_method: UV_PIN },
            )
            .map_err(|e| self.refuse(e))?;
        let mut sig1 = [0u8; 80];
        let l1 = self.sign(classical, &signing.classical, &mut sig1)?;
        let mut sig2 = [0u8; webauthn::MAX_ML_DSA_SIGNATURE];
        let l2 = self.sign(&pq, &signing.pq, &mut sig2)?;
        state::count_signatures(&mut self.client, 2);
        self.panel.show(&Page::Approval(&signing.view), Footer::Signed(n2));

        let mut w = Writer::new(out);
        w.map(4).int(1).map(2).text("id").bytes(&classical.id).text("type").text("public-key");
        w.int(2).bytes(signing.classical.authenticator_data()).int(3).bytes(&sig1[..l1]);
        // unsignedExtensionOutputs (CTAP 2.2): the post-quantum leg.
        w.int(8).map(1).text(PURSER_EXT).map(3);
        w.text("id")
            .bytes(&pq.id)
            .text("authData")
            .bytes(signing.pq.authenticator_data())
            .text("signature")
            .bytes(&sig2[..l2]);
        w.finish().map_err(cbor)
    }

    #[inline(never)]
    fn client_pin(&mut self, body: &[u8], out: &mut [u8]) -> Answer {
        let m = Reader::new(body).only().map_err(cbor)?;
        let sub = need(&m, 2)?.as_int().map_err(cbor)?;
        match sub {
            0x01 => {
                let left = state::pin_retries(&mut self.client);
                let mut w = Writer::new(out);
                w.map(1).int(3).uint(u64::from(left));
                w.finish().map_err(cbor)
            }
            0x03 => {
                if state::pin_hash(&mut self.client).is_some() {
                    return Err(ERR_PIN_AUTH_INVALID); // changing a PIN is not offered
                }
                let new_pin = need(&m, 5)?.as_bytes().map_err(cbor)?;
                if !(4..=63).contains(&new_pin.len()) || core::str::from_utf8(new_pin).is_err() {
                    return Err(ERR_PIN_POLICY_VIOLATION);
                }
                let mut h: [u8; 32] = Sha256::digest(new_pin).into();
                let r = state::set_pin(&mut self.client, &h);
                h.zeroize();
                r.map_err(|_| ERR_OTHER)?;
                Ok(0)
            }
            0x05 => {
                let stored = state::pin_hash(&mut self.client).ok_or(ERR_PIN_NOT_SET)?;
                let mut entered = hash32(need(&m, 6)?.as_bytes().map_err(cbor)?)?;
                let r = pin::verify(&mut state::PinTries::open(&mut self.client), &stored, &entered);
                entered.zeroize();
                match r {
                    Ok(()) => {}
                    Err(pin::PinError::Wrong { .. }) => return Err(ERR_PIN_INVALID),
                    Err(pin::PinError::Blocked) => return Err(ERR_PIN_BLOCKED),
                    Err(pin::PinError::Store) => return Err(ERR_OTHER),
                }
                let rnd = tcall!(self.client.random_bytes(32)).map_err(|_| ERR_OTHER)?.bytes;
                let mut token = [0u8; 32];
                token.copy_from_slice(rnd.get(..32).ok_or(ERR_OTHER)?);
                let mut w = Writer::new(out);
                w.map(1).int(2).bytes(&token);
                self.token = Some(token);
                token.zeroize();
                w.finish().map_err(cbor)
            }
            _ => Err(ERR_INVALID_PARAMETER),
        }
    }
}

impl<C, P> Drop for Authenticator<'_, C, P> {
    fn drop(&mut self) {
        if let Some(t) = self.token.as_mut() {
            t.zeroize();
        }
    }
}
