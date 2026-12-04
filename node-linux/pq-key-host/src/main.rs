//! purser-pq-key-host: Purser's post-quantum passkey on Linux, as a Chrome native messaging host
//! (com.purser.pq_key_host, protocol "purser.pq-key-host/v1", docs/security/pq-key-host.md).
//!
//! The ML-DSA-65 seed is sealed by the TPM 2.0 to the boot state (PCR policy) and to a PIN (PolicyAuthValue, under the
//! TPM's dictionary-attack lockout), and released only to this process, for one signature, after the person has
//! confirmed in an OS window outside the browser what the host recomputed from the terms (origin, payee, amount,
//! currency, terms hash) and typed the PIN into pinentry. The browser and the page never see the seed or the PIN.
//! TPM 2.0 has no ML-DSA: the signature itself is computed here, in mlock'd memory, and the seed and expanded key are
//! zeroized right after. Test money only.

mod config;
mod framing;
mod jcs;
mod second_factor;
mod secure;
mod store;
mod tpm;
mod ui;
mod webauthn;

use crate::config::{Config, PcrPolicy};
use crate::jcs::J;
use crate::secure::Locked;
use crate::store::{Credential, StoredPolicy, StoredSecondFactor};
use crate::tpm::{Policy, TpmFailure};
use crate::webauthn::{b64u, unb64u, Decision};
use libcrux_ml_dsa::ml_dsa_65::{self, MLDSA65SigningKey};
use serde_json::{json, Value};
use std::io::{stdin, stdout};
use zeroize::Zeroize;

pub const PROTOCOL: &str = "purser.pq-key-host/v1";
const VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_MESSAGES: usize = 16;
const SIGNING_KEY_SIZE: usize = 4032;

struct Refusal {
    code: &'static str,
    message: String,
    extra: Option<Value>,
}

fn refuse(code: &'static str, message: impl Into<String>) -> Refusal {
    Refusal { code, message: message.into(), extra: None }
}

fn tpm_refusal(f: TpmFailure) -> Refusal {
    let message = f.to_string();
    match f {
        TpmFailure::WrongPin { counter, max } => Refusal { code: "pin_wrong", message, extra: Some(json!({ "lockout": { "failedTries": counter, "maxTries": max } })) },
        TpmFailure::Lockout => refuse("tpm_lockout", message),
        TpmFailure::BootStateChanged(_) => refuse("boot_state_changed", message),
        TpmFailure::NotThisTpm => refuse("not_this_tpm", message),
        TpmFailure::Other(_) => refuse("tpm_error", message),
    }
}

fn now_epoch() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

fn iso_now() -> String {
    let t = now_epoch();
    let (days, secs) = (t.div_euclid(86400), t.rem_euclid(86400));
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", secs / 3600, (secs / 60) % 60, secs % 60)
}

/// Every request member, checked: known names only, strings only.
fn fields<'a>(msg: &'a J, allowed: &[&str]) -> Result<(), Refusal> {
    let J::Obj(members) = msg else { return Err(refuse("bad_message", "a message is a JSON object")) };
    if let Some((k, _)) = members.iter().find(|(k, _)| !allowed.contains(&k.as_str())) {
        return Err(refuse("bad_message", format!("unknown member {:?}", ui::clean(k, 40))));
    }
    Ok(())
}

fn req_str<'a>(msg: &'a J, key: &str, max: usize) -> Result<&'a str, Refusal> {
    let s = msg.str(key).ok_or_else(|| refuse("bad_message", format!("{key} is required (a string)")))?;
    if s.is_empty() || s.len() > max {
        return Err(refuse("bad_message", format!("{key} must be 1 to {max} bytes")));
    }
    Ok(s)
}

/// The policy a credential was sealed to, with what the config says about where the signed policies are.
fn resolve_policy(stored: &StoredPolicy, cfg: &Config) -> Result<Policy, Refusal> {
    match stored {
        StoredPolicy::Literal { pcrs } => Ok(Policy::Literal { pcrs: pcrs.clone() }),
        StoredPolicy::Signed { literal_pcrs, signed_pcrs, public_key_sha256 } => {
            let PcrPolicy::Signed { public_key_pem, signature_json, .. } = &cfg.pcr_policy else {
                return Err(refuse("not_configured", "this credential was sealed to a signed PCR policy; the config no longer names one"));
            };
            let pem = std::fs::read_to_string(public_key_pem).map_err(|e| refuse("not_configured", format!("{}: {e}", public_key_pem.display())))?;
            let key = tpm::rsa_pub_from_pem(&pem).map_err(|e| refuse("not_configured", e))?;
            if webauthn::hex(&key.fingerprint) != *public_key_sha256 {
                return Err(refuse("boot_state_changed", "the PCR-signing public key is not the one this credential was sealed to"));
            }
            let sigs = std::fs::read_to_string(signature_json).map_err(|e| refuse("boot_state_changed", format!("no signed PCR policy for this boot ({}: {e})", signature_json.display())))?;
            let signatures = tpm::parse_signature_json(&sigs).map_err(|e| refuse("boot_state_changed", e))?;
            Ok(Policy::Signed { literal: literal_pcrs.clone(), signed: signed_pcrs.clone(), key, signatures })
        }
    }
}

fn policy_for_new(cfg: &Config) -> Result<(Policy, StoredPolicy), Refusal> {
    match &cfg.pcr_policy {
        PcrPolicy::Literal { pcrs } => Ok((Policy::Literal { pcrs: pcrs.clone() }, StoredPolicy::Literal { pcrs: pcrs.clone() })),
        PcrPolicy::Signed { literal_pcrs, signed_pcrs, public_key_pem, .. } => {
            let pem = std::fs::read_to_string(public_key_pem).map_err(|e| refuse("not_configured", format!("{}: {e}", public_key_pem.display())))?;
            let key = tpm::rsa_pub_from_pem(&pem).map_err(|e| refuse("not_configured", e))?;
            let stored = StoredPolicy::Signed { literal_pcrs: literal_pcrs.clone(), signed_pcrs: signed_pcrs.clone(), public_key_sha256: webauthn::hex(&key.fingerprint) };
            let stored_clone = stored.clone();
            let p = resolve_policy(&stored_clone, cfg).or_else(|_| Ok::<Policy, Refusal>(Policy::Signed { literal: literal_pcrs.clone(), signed: signed_pcrs.clone(), key, signatures: vec![] }))?;
            Ok((p, stored))
        }
    }
}

struct Session<'a> {
    cfg: &'a Config,
    memory_locked: bool,
}

impl Session<'_> {
    fn need_locked_memory(&self) -> Result<(), Refusal> {
        if self.memory_locked || self.cfg.allow_unlocked_memory {
            Ok(())
        } else {
            Err(refuse("memory_not_locked", "mlockall failed (raise LimitMEMLOCK / memlock), so no key is opened: its pages could reach swap"))
        }
    }

    fn hello(&self, msg: &J) -> Result<Value, Refusal> {
        fields(msg, &["protocol", "id", "op"])?;
        let data = self.cfg.data_dir().map_err(|e| refuse("not_configured", e))?;
        let creds: Vec<Value> = store::list(&data).iter().map(|c| json!({ "credentialId": c.credential_id, "rpId": c.rp_id, "userName": c.user_name, "spkiSha256": c.spki_sha256, "createdAt": c.created_at, "secondFactor": c.second_factor.is_some() })).collect();
        let policy = match &self.cfg.pcr_policy {
            PcrPolicy::Literal { pcrs } => json!({ "mode": "literal", "pcrs": pcrs }),
            PcrPolicy::Signed { literal_pcrs, signed_pcrs, .. } => json!({ "mode": "signed", "literalPcrs": literal_pcrs, "signedPcrs": signed_pcrs }),
        };
        Ok(json!({ "host": { "name": "purser-pq-key-host", "version": VERSION }, "alg": webauthn::ML_DSA_65_COSE_ALG, "credentials": creds, "policy": policy, "secondFactor": self.cfg.second_factor.is_some(), "memoryLocked": self.memory_locked }))
    }

    fn ask_new_pin(&self, rp_id: &str) -> Result<zeroize::Zeroizing<String>, Refusal> {
        let title = "Purser: new passkey PIN";
        let pin = ui::get_pin(&self.cfg.pinentry, title, &format!("Choose a PIN for the post-quantum passkey for {rp_id} (at least {} characters). The TPM counts wrong PINs and locks out guessing.", self.cfg.min_pin_length), "PIN:")
            .map_err(|e| refuse("user_refused", e))?
            .ok_or_else(|| refuse("user_refused", "no PIN was entered"))?;
        if pin.chars().count() < self.cfg.min_pin_length {
            return Err(refuse("pin_too_short", format!("the PIN must have at least {} characters", self.cfg.min_pin_length)));
        }
        let again = ui::get_pin(&self.cfg.pinentry, title, "Type the same PIN again.", "PIN:").map_err(|e| refuse("user_refused", e))?.ok_or_else(|| refuse("user_refused", "no PIN was entered"))?;
        if *again != *pin {
            return Err(refuse("pin_mismatch", "the two PINs differ"));
        }
        Ok(pin)
    }

    fn create(&self, msg: &J) -> Result<Value, Refusal> {
        fields(msg, &["protocol", "id", "op", "rpId", "userName"])?;
        let rp_id = req_str(msg, "rpId", 253)?;
        let user_name = ui::clean(req_str(msg, "userName", 128)?, 64);
        self.cfg.rp(rp_id).ok_or_else(|| refuse("unknown_rp", "this relying party is not configured on this machine"))?;
        self.need_locked_memory()?;
        let (policy, stored_policy) = policy_for_new(self.cfg)?;
        let text = format!(
            "Create a post-quantum passkey (ML-DSA-65) on this machine?\n\nFor:      {}\nAccount:  {}\n\nIts seed will be sealed by this computer's TPM to the current boot state and to a PIN you choose next.",
            ui::clean(rp_id, 120),
            user_name
        );
        if ui::confirm(&self.cfg.confirm, "Purser: create a passkey", &text, "Create").map_err(|e| refuse("user_refused", e))? != ui::Answer::Yes {
            return Err(refuse("user_refused", "creation refused in the confirmation window"));
        }
        let pin = self.ask_new_pin(rp_id)?;
        let mut id_bytes = [0u8; 16];
        getrandom::getrandom(&mut id_bytes).map_err(|e| refuse("internal", e.to_string()))?;
        let credential_id = b64u(&id_bytes);
        let mut tpm = tpm::Tpm::open(&self.cfg.tcti).map_err(tpm_refusal)?;
        let (second, second_secret) = match &self.cfg.second_factor {
            Some(sf) => {
                let mut salt = [0u8; 32];
                getrandom::getrandom(&mut salt).map_err(|e| refuse("internal", e.to_string()))?;
                let salt = b64u(&salt);
                let (handle, secret) = second_factor::enrol(&sf.program, rp_id, &credential_id, &salt).map_err(|e| refuse("second_factor_failed", e))?;
                (Some(StoredSecondFactor { salt, handle }), Some(secret))
            }
            None => (None, None),
        };
        // The seed: the OS's randomness XOR the TPM's, so either alone being good is enough.
        let mut seed = secure::os_random32().map_err(|e| refuse("internal", e))?;
        let tpm_random = tpm.random32().map_err(tpm_refusal)?;
        for (s, t) in seed.bytes_mut().iter_mut().zip(tpm_random.iter()) {
            *s ^= t;
        }
        drop(tpm_random);
        let auth = tpm::auth_value(&pin, second_secret.as_ref().map(|s| s.bytes().as_slice()));
        let mut sk = Box::new(MLDSA65SigningKey::zero());
        let sk_locked = unsafe { libc::mlock(sk.as_mut_slice().as_mut_ptr() as *const libc::c_void, SIGNING_KEY_SIZE) == 0 };
        let mut vk = [0u8; webauthn::ML_DSA_65_PUBLIC_KEY];
        ml_dsa_65::portable::generate_key_pair_mut(*seed.bytes(), sk.as_ref_mut(), &mut vk);
        sk.as_mut_slice().zeroize();
        if sk_locked {
            unsafe { libc::munlock(sk.as_mut_slice().as_mut_ptr() as *const libc::c_void, SIGNING_KEY_SIZE) };
        }
        drop(sk);
        let sealed = tpm.seal(seed.bytes(), &auth, &policy).map_err(tpm_refusal)?;
        // Before anything is stored: the seal must open under the policy and the PIN, to this exact seed.
        let back = tpm.unseal(&sealed, &auth, &policy).map_err(tpm_refusal)?;
        if back.as_slice() != seed.bytes().as_slice() {
            return Err(refuse("tpm_error", "the sealed seed did not come back unchanged"));
        }
        drop(back);
        drop(seed);
        secure::scrub_stack();
        let spki = webauthn::spki_sha256(&vk);
        let cred = Credential {
            format: store::FORMAT.into(),
            credential_id: credential_id.clone(),
            rp_id: rp_id.into(),
            user_name,
            alg: webauthn::ML_DSA_65_COSE_ALG,
            public_key: b64u(&vk),
            spki_sha256: spki.clone(),
            policy: stored_policy,
            second_factor: second,
            created_at: iso_now(),
        };
        let data = self.cfg.data_dir().map_err(|e| refuse("not_configured", e))?;
        store::save(&data, &cred, &sealed.public, &sealed.private).map_err(|e| refuse("internal", e))?;
        Ok(json!({ "credentialId": credential_id, "rpId": rp_id, "alg": webauthn::ML_DSA_65_COSE_ALG, "publicKeyCose": b64u(&webauthn::cose_akp(&vk)), "publicKey": b64u(&vk), "spkiSha256": spki }))
    }

    fn sign(&self, msg: &J) -> Result<Value, Refusal> {
        fields(msg, &["protocol", "id", "op", "rpId", "credentialId", "decision", "terms", "clientDataJSON"])?;
        let rp_id = req_str(msg, "rpId", 253)?;
        let credential_id = req_str(msg, "credentialId", 22)?;
        let decision = match req_str(msg, "decision", 16)? {
            "approve" => Decision::Approve,
            "reject" => Decision::Reject,
            _ => return Err(refuse("bad_message", "decision is approve or reject")),
        };
        let terms = msg.get("terms").ok_or_else(|| refuse("bad_message", "terms is required (the exact terms object)"))?;
        let client_data = unb64u(req_str(msg, "clientDataJSON", 8192)?).map_err(|e| refuse("bad_message", format!("clientDataJSON: {e}")))?;
        let rp = self.cfg.rp(rp_id).ok_or_else(|| refuse("unknown_rp", "this relying party is not configured on this machine"))?;
        let data = self.cfg.data_dir().map_err(|e| refuse("not_configured", e))?;
        let (cred, public, private) = store::load(&data, credential_id).map_err(|e| refuse("unknown_credential", e))?;
        if cred.rp_id != rp_id {
            return Err(refuse("unknown_credential", "this credential belongs to another relying party"));
        }
        let view = webauthn::view_terms(terms, decision, now_epoch()).map_err(|e| refuse("terms_refused", e))?;
        let challenge = webauthn::approval_challenge(&view.decision_sha256).map_err(|e| refuse("terms_refused", e))?;
        let origin = webauthn::check_client_data(&client_data, &challenge, &rp.origins).map_err(|e| refuse("client_data_refused", e))?;
        self.need_locked_memory()?;
        let policy = resolve_policy(&cred.policy, self.cfg)?;

        let verb = if decision == Decision::Approve { "APPROVE" } else { "REJECT" };
        let or_none = |v: &Option<String>| v.as_deref().map(|s| ui::clean(s, 120)).unwrap_or_else(|| "(not in these terms)".into());
        let text = format!(
            "{verb} this {kind} with your post-quantum passkey?\n\nOrigin:     {origin}\nProposal:   {pid}\nPayee:      {payee}\nAmount:     {amount} {currency}\nExpires:    {exp}{test}\n\nTerms SHA-256 (recomputed here from the terms):\n{hash}\n\nCompare this hash with the one on the approval page. Sign only if they match.",
            kind = ui::clean(&view.kind, 60),
            origin = ui::clean(&origin, 120),
            pid = ui::clean(&view.proposal_id, 60),
            payee = or_none(&view.payee),
            amount = or_none(&view.amount),
            currency = view.currency.as_deref().map(|s| ui::clean(s, 8)).unwrap_or_default(),
            exp = ui::clean(&view.expires_at, 30),
            test = match view.test_money { Some(true) => "\nMoney:      test money", _ => "" },
            hash = ui::grouped(&view.terms_sha256),
        );
        if ui::confirm(&self.cfg.confirm, "Purser: sign this approval?", &text, "Sign").map_err(|e| refuse("user_refused", e))? != ui::Answer::Yes {
            return Err(refuse("user_refused", "refused in the confirmation window"));
        }
        let desc = format!("PIN for the passkey for {}: {} {} to {}, terms {}…", ui::clean(rp_id, 60), or_none(&view.amount), view.currency.as_deref().map(|s| ui::clean(s, 8)).unwrap_or_default(), or_none(&view.payee), &view.terms_sha256[..16]);
        let pin = ui::get_pin(&self.cfg.pinentry, "Purser: passkey PIN", &desc, "PIN:").map_err(|e| refuse("user_refused", e))?.ok_or_else(|| refuse("user_refused", "no PIN was entered"))?;
        let second_secret = match (&cred.second_factor, &self.cfg.second_factor) {
            (Some(s), Some(sf)) => Some(second_factor::derive(&sf.program, rp_id, credential_id, &s.salt, &s.handle).map_err(|e| refuse("second_factor_failed", e))?),
            (Some(_), None) => return Err(refuse("not_configured", "this credential needs its second factor; the config names none")),
            (None, _) => None,
        };
        let auth = tpm::auth_value(&pin, second_secret.as_ref().map(|s| s.bytes().as_slice()));
        drop(pin);
        drop(second_secret);
        let mut tpm = tpm::Tpm::open(&self.cfg.tcti).map_err(tpm_refusal)?;
        let sealed = tpm::Sealed { public, private };
        let unsealed = tpm.unseal(&sealed, &auth, &policy).map_err(tpm_refusal)?;
        drop(auth);
        let mut seed = Locked::<32>::new();
        if unsealed.len() != 32 {
            return Err(refuse("tpm_error", "the sealed seed is not 32 bytes"));
        }
        seed.bytes_mut().copy_from_slice(&unsealed);
        drop(unsealed);

        let auth_data = webauthn::authenticator_data(rp_id);
        let mut message = auth_data.clone();
        message.extend_from_slice(&webauthn::sha256(&[&client_data]));
        let mut randomness = secure::os_random32().map_err(|e| refuse("internal", e))?;
        let mut sk = Box::new(MLDSA65SigningKey::zero());
        let sk_locked = unsafe { libc::mlock(sk.as_mut_slice().as_mut_ptr() as *const libc::c_void, SIGNING_KEY_SIZE) == 0 };
        let mut vk = [0u8; webauthn::ML_DSA_65_PUBLIC_KEY];
        ml_dsa_65::portable::generate_key_pair_mut(*seed.bytes(), sk.as_ref_mut(), &mut vk);
        drop(seed);
        let signed = if b64u(&vk) != cred.public_key {
            Err(refuse("tpm_error", "the unsealed key is not this credential's"))
        } else {
            ml_dsa_65::portable::sign(&sk, &message, b"", *randomness.bytes()).map_err(|_| refuse("internal", "ML-DSA signing failed"))
        };
        sk.as_mut_slice().zeroize();
        if sk_locked {
            unsafe { libc::munlock(sk.as_mut_slice().as_mut_ptr() as *const libc::c_void, SIGNING_KEY_SIZE) };
        }
        drop(sk);
        randomness.bytes_mut().zeroize();
        secure::scrub_stack();
        let signature = signed?;
        if signature.as_slice().len() != webauthn::ML_DSA_65_SIGNATURE {
            return Err(refuse("internal", "an ML-DSA-65 signature is 3309 bytes"));
        }
        Ok(json!({
            "credentialId": credential_id,
            "authenticatorData": b64u(&auth_data),
            "signature": b64u(signature.as_slice()),
            "termsSha256": view.terms_sha256,
            "decisionSha256": view.decision_sha256,
            "userHandle": Value::Null,
        }))
    }

    fn handle(&self, raw: &[u8]) -> Value {
        let parsed = std::str::from_utf8(raw).map_err(|_| refuse("bad_message", "a message is UTF-8 JSON")).and_then(|t| jcs::parse(t).map_err(|e| refuse("bad_message", e)));
        let id = parsed.as_ref().ok().and_then(|m| m.str("id")).filter(|s| s.len() <= 64 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')).unwrap_or("").to_string();
        let op = parsed.as_ref().ok().and_then(|m| m.str("op")).unwrap_or("").to_string();
        let result = parsed.and_then(|m| {
            if m.str("protocol") != Some(PROTOCOL) {
                return Err(refuse("bad_protocol", format!("this host speaks {PROTOCOL} only")));
            }
            if id.is_empty() {
                return Err(refuse("bad_message", "id is 1 to 64 characters [A-Za-z0-9_-]"));
            }
            match op.as_str() {
                "hello" => self.hello(&m),
                "create" => self.create(&m),
                "sign" => self.sign(&m),
                _ => Err(refuse("bad_message", "op is hello, create or sign")),
            }
        });
        let op_out = if ["hello", "create", "sign"].contains(&op.as_str()) { Value::String(op) } else { Value::Null };
        match result {
            Ok(Value::Object(mut body)) => {
                body.insert("protocol".into(), PROTOCOL.into());
                body.insert("id".into(), id.into());
                body.insert("op".into(), op_out);
                body.insert("ok".into(), true.into());
                Value::Object(body)
            }
            Ok(_) => error_value(&id, op_out, refuse("internal", "no answer")),
            Err(r) => error_value(&id, op_out, r),
        }
    }
}

fn error_value(id: &str, op: Value, r: Refusal) -> Value {
    let mut error = json!({ "code": r.code, "message": r.message });
    if let (Some(Value::Object(extra)), Value::Object(e)) = (r.extra, &mut error) {
        e.extend(extra);
    }
    json!({ "protocol": PROTOCOL, "id": id, "op": op, "ok": false, "error": error })
}

fn reply(v: &Value) {
    let _ = framing::write_message(&mut stdout().lock(), v.to_string().as_bytes());
}

fn main() {
    // tpm2-tss logs TPM errors to stderr; the host answers them in its own words instead.
    if std::env::var_os("TSS2_LOG").is_none() {
        std::env::set_var("TSS2_LOG", "all+NONE");
    }
    let hardening = secure::harden_process();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--version") {
        println!("purser-pq-key-host {VERSION} ({PROTOCOL})");
        return;
    }
    // Chrome starts a native messaging host with the caller's origin as its only argument on Linux.
    let caller = match args.as_slice() {
        [one] if one.starts_with("chrome-extension://") => one.clone(),
        _ => {
            reply(&error_value("", Value::Null, refuse("caller_refused", "started without exactly one chrome-extension:// origin argument")));
            std::process::exit(2);
        }
    };
    let cfg = match config::load() {
        Ok(c) => c,
        Err(e) => {
            reply(&error_value("", Value::Null, refuse("not_configured", e)));
            std::process::exit(1);
        }
    };
    if caller != cfg.allowed_origin {
        reply(&error_value("", Value::Null, refuse("caller_refused", "this extension may not use the key host")));
        std::process::exit(3);
    }
    let session = Session { cfg: &cfg, memory_locked: hardening.memory_locked };
    let mut input = stdin().lock();
    for _ in 0..MAX_MESSAGES {
        match framing::read_message(&mut input) {
            Ok(raw) => reply(&session.handle(&raw)),
            Err(framing::FrameError::Eof) => return,
            Err(e) => {
                // After a bad frame the stream cannot be trusted to resynchronise: answer once and stop.
                reply(&error_value("", Value::Null, refuse("bad_message", format!("bad frame: {e:?}"))));
                std::process::exit(4);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The same seed gives the same ML-DSA-65 public key in libcrux (here) and in @noble/post-quantum (the server's
    /// verifier and the extension): seed 00 01 .. 1f, public key SHA-256 computed with noble 0.7.1.
    #[test]
    fn libcrux_and_noble_derive_the_same_key_from_a_seed() {
        let seed: [u8; 32] = core::array::from_fn(|i| i as u8);
        let mut sk = Box::new(MLDSA65SigningKey::zero());
        let mut vk = [0u8; webauthn::ML_DSA_65_PUBLIC_KEY];
        ml_dsa_65::portable::generate_key_pair_mut(seed, sk.as_ref_mut(), &mut vk);
        assert_eq!(webauthn::hex(&webauthn::sha256(&[&vk])), "d666806e11cee19a7c989f7445f90dd419cf4d2d51db8c0fdb4c0f0a542238c9");
        let sig = ml_dsa_65::portable::sign(&sk, b"purser", b"", [7u8; 32]).unwrap();
        assert_eq!(sig.as_slice().len(), webauthn::ML_DSA_65_SIGNATURE);
    }

    #[test]
    fn iso_now_is_iso() {
        assert!(webauthn::epoch_seconds(&iso_now()).is_some());
    }
}
