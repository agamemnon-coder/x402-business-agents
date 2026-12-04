//! Where a credential lives: <data dir>/credentials/<credential id>/ (directory 0700, files 0600):
//!   sealed.pub, sealed.priv   the TPM's blobs (TPM2B_PUBLIC and TPM2B_PRIVATE): only this TPM, under the policy and
//!                             the PIN, opens them; copied elsewhere they are useless
//!   credential.json           the public key, the RP, the policy it was sealed to, the second factor's handle
//! Never the seed, the PIN or anything derived from them.

use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields, rename_all_fields = "camelCase", tag = "mode")]
pub enum StoredPolicy {
    #[serde(rename = "literal")]
    Literal { pcrs: Vec<u8> },
    #[serde(rename = "signed")]
    Signed { literal_pcrs: Vec<u8>, signed_pcrs: Vec<u8>, public_key_sha256: String },
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct StoredSecondFactor {
    /// The salt the second factor's secret is derived over (base64url, 32 bytes) and its opaque handle (for FIDO2,
    /// the YubiKey credential id); neither is secret.
    pub salt: String,
    pub handle: String,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Credential {
    pub format: String,
    pub credential_id: String,
    pub rp_id: String,
    pub user_name: String,
    pub alg: i64,
    pub public_key: String,
    pub spki_sha256: String,
    pub policy: StoredPolicy,
    pub second_factor: Option<StoredSecondFactor>,
    pub created_at: String,
}

pub const FORMAT: &str = "purser.pq-key-host.credential/v1";

pub fn valid_credential_id(id: &str) -> bool {
    id.len() == 22 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn dir_of(data: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_credential_id(id) {
        return Err("a credential id is 22 base64url characters".into());
    }
    Ok(data.join("credentials").join(id))
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut f = OpenOptions::new().write(true).create_new(true).mode(0o600).open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    f.write_all(bytes).map_err(|e| e.to_string())?;
    f.sync_all().map_err(|e| e.to_string())
}

pub fn save(data: &Path, c: &Credential, public: &[u8], private: &[u8]) -> Result<(), String> {
    fs::DirBuilder::new().recursive(true).mode(0o700).create(data.join("credentials")).map_err(|e| format!("{}: {e}", data.display()))?;
    let dir = dir_of(data, &c.credential_id)?;
    let tmp = dir.with_extension("partial");
    let _ = fs::remove_dir_all(&tmp);
    fs::DirBuilder::new().mode(0o700).create(&tmp).map_err(|e| e.to_string())?;
    write_new(&tmp.join("sealed.pub"), public)?;
    write_new(&tmp.join("sealed.priv"), private)?;
    write_new(&tmp.join("credential.json"), serde_json::to_string_pretty(c).map_err(|e| e.to_string())?.as_bytes())?;
    fs::rename(&tmp, &dir).map_err(|e| format!("{}: {e}", dir.display()))
}

pub fn load(data: &Path, id: &str) -> Result<(Credential, Vec<u8>, Vec<u8>), String> {
    let dir = dir_of(data, id)?;
    let read = |n: &str| fs::read(dir.join(n)).map_err(|_| "no such credential on this machine".to_string());
    let c: Credential = serde_json::from_slice(&read("credential.json")?).map_err(|e| format!("credential.json: {e}"))?;
    if c.format != FORMAT || c.credential_id != id {
        return Err("credential.json does not describe this credential".into());
    }
    Ok((c, read("sealed.pub")?, read("sealed.priv")?))
}

pub fn list(data: &Path) -> Vec<Credential> {
    let Ok(rd) = fs::read_dir(data.join("credentials")) else { return vec![] };
    let mut out: Vec<Credential> = rd
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| valid_credential_id(n))
        .filter_map(|n| load(data, &n).ok().map(|(c, _, _)| c))
        .collect();
    out.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    out
}
