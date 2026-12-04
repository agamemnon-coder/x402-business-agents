//! The key host's configuration: a JSON file the owner writes as root (/etc/purser/pq-key-host.json, mode 0644,
//! owned by root), never anything the browser or a page sends. It names the one extension that may call the host, the
//! relying parties and their web origins, the TPM, the PCR policy, the dialog programs and the optional second factor.
//! PURSER_PQ_KEY_HOST_CONFIG points elsewhere (the tests use it); the file must then belong to root or to this user and
//! be writable by no one else.

use serde::Deserialize;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

pub const DEFAULT_PATH: &str = "/etc/purser/pq-key-host.json";

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RelyingParty {
    pub rp_id: String,
    /// The web origins whose clientDataJSON is accepted for this RP, e.g. "https://app.example".
    pub origins: Vec<String>,
}

#[derive(Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields, rename_all_fields = "camelCase", tag = "mode")]
pub enum PcrPolicy {
    /// Seal to the current values of these PCRs (sha256 bank), e.g. [0, 2, 4, 7, 9]: any change to firmware, boot
    /// loader, kernel or initrd measured there stops the unseal until the credential is made again.
    #[serde(rename = "literal")]
    Literal { pcrs: Vec<u8> },
    /// Seal to literal PCRs (e.g. [7], Secure Boot state) AND to a signed policy over `signed_pcrs` (e.g. [11], the
    /// UKI's kernel, initrd and command line): any PCR 11 value the owner's key signed (systemd-measure / ukify) opens it,
    /// so a signed OS update keeps working and an unsigned kernel, initrd or command line does not.
    #[serde(rename = "signed")]
    Signed { literal_pcrs: Vec<u8>, signed_pcrs: Vec<u8>, public_key_pem: PathBuf, signature_json: PathBuf },
}

#[derive(Deserialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum DialogKind {
    /// zenity --question (GTK), or kdialog when that is the program; a terminal on /dev/tty when there is no display.
    Auto,
    Zenity,
    Kdialog,
    Tty,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Confirm {
    pub kind: DialogKind,
    pub program: PathBuf,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SecondFactor {
    /// A program (absolute path) that speaks node-linux/pq-key-host/second-factor.md: JSON in on stdin, 32 bytes out.
    /// The shipped one is fido2-hmac-secret.sh (libfido2, a YubiKey's hmac-secret extension).
    pub program: PathBuf,
}

#[derive(Deserialize, Debug, Clone)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Config {
    pub v: u32,
    /// chrome-extension://<32 letters a-p>/ : the only caller accepted (Chrome passes it as the first argument).
    pub allowed_origin: String,
    pub relying_parties: Vec<RelyingParty>,
    /// A TCTI: "device:/dev/tpmrm0" (the kernel's resource manager) on the ThinkPad; "swtpm:host=...,port=..." in tests.
    pub tcti: String,
    pub data_dir: Option<PathBuf>,
    pub pcr_policy: PcrPolicy,
    pub confirm: Confirm,
    /// A pinentry program (Assuan): pinentry-gnome3, pinentry-qt or pinentry-curses.
    pub pinentry: PathBuf,
    #[serde(default)]
    pub second_factor: Option<SecondFactor>,
    #[serde(default = "default_min_pin")]
    pub min_pin_length: usize,
    /// Only for tests in containers whose memlock limit is too small: sign even when mlockall fails.
    #[serde(default)]
    pub allow_unlocked_memory: bool,
}

fn default_min_pin() -> usize {
    8
}

fn valid_extension_origin(o: &str) -> bool {
    let Some(rest) = o.strip_prefix("chrome-extension://") else { return false };
    let Some(id) = rest.strip_suffix('/') else { return false };
    id.len() == 32 && id.bytes().all(|c| (b'a'..=b'p').contains(&c))
}

fn valid_rp_id(rp: &str) -> bool {
    !rp.is_empty()
        && rp.len() <= 253
        && rp.split('.').all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-') && !l.starts_with('-') && !l.ends_with('-'))
}

fn valid_pcrs(p: &[u8]) -> bool {
    !p.is_empty() && p.len() <= 24 && p.iter().all(|&x| x < 24) && p.windows(2).all(|w| w[0] < w[1])
}

impl Config {
    pub fn validate(&self) -> Result<(), String> {
        if self.v != 1 {
            return Err("config v must be 1".into());
        }
        if !valid_extension_origin(&self.allowed_origin) {
            return Err("allowedOrigin must be chrome-extension://<32 letters a-p>/".into());
        }
        if self.relying_parties.is_empty() {
            return Err("relyingParties is empty".into());
        }
        for rp in &self.relying_parties {
            if !valid_rp_id(&rp.rp_id) {
                return Err(format!("rpId {:?} is not a lowercase domain name", rp.rp_id));
            }
            if rp.origins.is_empty() || rp.origins.iter().any(|o| !(o.starts_with("https://") || o.starts_with("http://localhost"))) {
                return Err(format!("{}: origins must be https:// (or http://localhost for development)", rp.rp_id));
            }
        }
        match &self.pcr_policy {
            PcrPolicy::Literal { pcrs } if !valid_pcrs(pcrs) => return Err("pcrPolicy.pcrs: ascending PCR numbers 0..23".into()),
            PcrPolicy::Signed { literal_pcrs, signed_pcrs, .. } => {
                if !valid_pcrs(signed_pcrs) || !(literal_pcrs.is_empty() || valid_pcrs(literal_pcrs)) {
                    return Err("pcrPolicy: ascending PCR numbers 0..23".into());
                }
                if literal_pcrs.iter().any(|p| signed_pcrs.contains(p)) {
                    return Err("pcrPolicy: a PCR is either literal or signed, not both".into());
                }
            }
            _ => {}
        }
        if !self.confirm.program.is_absolute() || !self.pinentry.is_absolute() {
            return Err("confirm.program and pinentry are absolute paths".into());
        }
        if let Some(sf) = &self.second_factor {
            if !sf.program.is_absolute() {
                return Err("secondFactor.program is an absolute path".into());
            }
        }
        if self.min_pin_length < 6 {
            return Err("minPinLength is at least 6".into());
        }
        Ok(())
    }

    pub fn rp(&self, rp_id: &str) -> Option<&RelyingParty> {
        self.relying_parties.iter().find(|r| r.rp_id == rp_id)
    }

    pub fn data_dir(&self) -> Result<PathBuf, String> {
        if let Some(d) = &self.data_dir {
            return Ok(d.clone());
        }
        if let Some(x) = std::env::var_os("XDG_DATA_HOME").filter(|x| !x.is_empty()) {
            return Ok(PathBuf::from(x).join("purser-pq-key-host"));
        }
        let home = std::env::var_os("HOME").ok_or("HOME is not set")?;
        Ok(PathBuf::from(home).join(".local/share/purser-pq-key-host"))
    }
}

fn check_file_owner(path: &Path) -> Result<(), String> {
    let m = std::fs::metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let me = unsafe { libc::geteuid() };
    if m.uid() != 0 && m.uid() != me {
        return Err(format!("{} belongs to another user", path.display()));
    }
    if m.mode() & 0o022 != 0 {
        return Err(format!("{} is writable by group or others", path.display()));
    }
    Ok(())
}

pub fn load() -> Result<Config, String> {
    let path = std::env::var_os("PURSER_PQ_KEY_HOST_CONFIG").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(DEFAULT_PATH));
    check_file_owner(&path)?;
    let text = std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let c: Config = serde_json::from_str(&text).map_err(|e| format!("{}: {e}", path.display()))?;
    c.validate()?;
    Ok(c)
}
