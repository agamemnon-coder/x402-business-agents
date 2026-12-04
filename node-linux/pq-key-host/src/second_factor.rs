//! The optional second factor: a program (absolute path in the root-owned config) that turns a fixed salt into 32
//! secret bytes, e.g. a YubiKey's FIDO2 hmac-secret (fido2-hmac-secret.sh, libfido2). Its bytes join the PIN in the
//! sealed object's authValue, so the TPM opens the seed only with the PIN AND the key's touch; neither alone does, and
//! a wrong one counts against the TPM's lockout like a wrong PIN.
//!
//! Protocol (one line of JSON each way, no numbers):
//!   in   {"protocol":"purser.second-factor/v1","op":"enrol","rpId":..,"credentialId":..,"salt":b64u(32)}
//!        {"protocol":"purser.second-factor/v1","op":"derive","rpId":..,"credentialId":..,"salt":..,"handle":..}
//!   out  {"handle":b64u,"secret":b64u(32)}   (enrol)      {"secret":b64u(32)}   (derive)
//! The program is started without a shell, with a fixed argument list and a small environment.

use crate::jcs;
use crate::secure::Locked;
use crate::webauthn::unb64u;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use zeroize::Zeroize;

pub const PROTOCOL: &str = "purser.second-factor/v1";

fn run(program: &Path, request: &str) -> Result<jcs::J, String> {
    let mut c = Command::new(program);
    c.env_clear();
    for k in ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "HOME", "LANG"] {
        if let Some(v) = std::env::var_os(k) {
            c.env(k, v);
        }
    }
    c.env("PATH", "/usr/bin:/bin");
    let mut child = c.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| format!("the second factor could not start ({e})"))?;
    child.stdin.take().ok_or("stdin")?.write_all(format!("{request}\n").as_bytes()).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    child.stdout.take().ok_or("stdout")?.take(4096).read_to_end(&mut out).map_err(|e| e.to_string())?;
    let status = child.wait().map_err(|e| e.to_string())?;
    let text = String::from_utf8(std::mem::take(&mut out)).map_err(|_| "the second factor's answer is not UTF-8")?;
    let parsed = if status.success() { jcs::parse(text.trim()).map_err(|e| format!("the second factor's answer: {e}")) } else { Err("the second factor refused (no key, no touch, or a wrong key)".into()) };
    let mut t = text;
    t.zeroize();
    parsed
}

fn secret_of(v: &jcs::J) -> Result<Locked<32>, String> {
    let mut raw = unb64u(v.str("secret").ok_or("the second factor gave no secret")?)?;
    if raw.len() != 32 {
        raw.zeroize();
        return Err("the second factor's secret is not 32 bytes".into());
    }
    let mut l = Locked::<32>::new();
    l.bytes_mut().copy_from_slice(&raw);
    raw.zeroize();
    Ok(l)
}

pub fn enrol(program: &Path, rp_id: &str, credential_id: &str, salt: &str) -> Result<(String, Locked<32>), String> {
    let req = serde_json::json!({ "protocol": PROTOCOL, "op": "enrol", "rpId": rp_id, "credentialId": credential_id, "salt": salt }).to_string();
    let v = run(program, &req)?;
    let handle = v.str("handle").ok_or("the second factor gave no handle")?.to_string();
    unb64u(&handle)?;
    if handle.len() > 1024 {
        return Err("the second factor's handle is too long".into());
    }
    Ok((handle, secret_of(&v)?))
}

pub fn derive(program: &Path, rp_id: &str, credential_id: &str, salt: &str, handle: &str) -> Result<Locked<32>, String> {
    let req = serde_json::json!({ "protocol": PROTOCOL, "op": "derive", "rpId": rp_id, "credentialId": credential_id, "salt": salt, "handle": handle }).to_string();
    secret_of(&run(program, &req)?)
}
