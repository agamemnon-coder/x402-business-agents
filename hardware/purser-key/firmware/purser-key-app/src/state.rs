//! What the app keeps in the Trussed filesystem (internal location): one record per credential (its class,
//! algorithm, RP ID hash and the Trussed id of its key, never key material), one signature counter per credential,
//! the number of signatures made (for the idle screen only), and the PIN's hash and retry counter. On the product the PIN and the counter move to the secure element (hardware/purser-key
//! docs/02-architecture.md); the state machines are the same (`purser_key_core::{pin, counter}`).

use core::fmt::Write;

use purser_key_core::counter::{CounterError, CounterStore};
use purser_key_core::display::Line;
use purser_key_core::pin;
use subtle::ConstantTimeEq;
use trussed_core::types::{KeyId, Location, Message, PathBuf};
use trussed_core::FilesystemClient;

/// Runs a Trussed syscall to completion; a client error is an error, never a panic.
macro_rules! tcall {
    ($e:expr) => {{
        match $e {
            Err(_) => Err(()),
            Ok(mut f) => loop {
                if let core::task::Poll::Ready(r) = f.poll() {
                    break r.map_err(|_| ());
                }
            },
        }
    }};
}
pub(crate) use tcall;

/// Length of a credential id (random, from the Trussed TRNG).
pub const CRED_ID_LEN: usize = 32;

/// A credential's class.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Class {
    /// Signs in anywhere (the standard CTAP path).
    Login,
    /// Signs only Purser terms or a binding it shows; refuses a bare clientDataHash.
    Approval,
}

/// A credential record.
#[derive(Debug, Clone, Copy)]
pub struct Credential {
    /// Its id.
    pub id: [u8; CRED_ID_LEN],
    /// Its class.
    pub class: Class,
    /// COSE algorithm.
    pub alg: i32,
    /// The Trussed key id of its private key or seed.
    pub key: KeyId,
    /// SHA-256 of its RP ID.
    pub rp_id_hash: [u8; 32],
}

const RECORD_LEN: usize = 1 + 1 + 4 + 16 + 32 + CRED_ID_LEN;

fn path_of(id: &[u8]) -> Result<PathBuf, ()> {
    path_in("cr/", id)
}

fn path_in(dir: &str, id: &[u8]) -> Result<PathBuf, ()> {
    if id.len() < 16 {
        return Err(());
    }
    let mut l = Line::<40>::new();
    let _ = l.write_str(dir);
    for b in &id[..16] {
        let _ = write!(l, "{b:02x}");
    }
    PathBuf::try_from(l.as_str()).map_err(|_| ())
}

fn read<C: FilesystemClient>(c: &mut C, path: &str) -> Option<Message> {
    let p = PathBuf::try_from(path).ok()?;
    tcall!(c.read_file(Location::Internal, p)).ok().map(|r| r.data)
}

fn write<C: FilesystemClient>(c: &mut C, path: &str, data: &[u8]) -> Result<(), ()> {
    let p = PathBuf::try_from(path).map_err(|_| ())?;
    let m = Message::try_from(data).map_err(|_| ())?;
    tcall!(c.write_file(Location::Internal, p, m, None)).map(|_| ())
}

/// Stores a credential record.
pub fn store_credential<C: FilesystemClient>(c: &mut C, cred: &Credential) -> Result<(), ()> {
    let mut b = [0u8; RECORD_LEN];
    b[0] = 1;
    b[1] = match cred.class {
        Class::Login => 0,
        Class::Approval => 1,
    };
    b[2..6].copy_from_slice(&cred.alg.to_be_bytes());
    b[6..22].copy_from_slice(&cred.key.value().to_be_bytes());
    b[22..54].copy_from_slice(&cred.rp_id_hash);
    b[54..].copy_from_slice(&cred.id);
    let m = Message::try_from(&b[..]).map_err(|_| ())?;
    tcall!(c.write_file(Location::Internal, path_of(&cred.id)?, m, None)).map(|_| ())
}

/// Loads the credential with this id, if this device made it.
pub fn load_credential<C: FilesystemClient>(c: &mut C, id: &[u8]) -> Option<Credential> {
    if id.len() != CRED_ID_LEN {
        return None;
    }
    let data = tcall!(c.read_file(Location::Internal, path_of(id).ok()?)).ok()?.data;
    if data.len() != RECORD_LEN || data[0] != 1 || !bool::from(data[54..].ct_eq(id)) {
        return None;
    }
    let mut cred_id = [0u8; CRED_ID_LEN];
    cred_id.copy_from_slice(id);
    let mut k = [0u8; 16];
    k.copy_from_slice(&data[6..22]);
    let mut rp = [0u8; 32];
    rp.copy_from_slice(&data[22..54]);
    Some(Credential {
        id: cred_id,
        class: if data[1] == 1 { Class::Approval } else { Class::Login },
        alg: i32::from_be_bytes([data[2], data[3], data[4], data[5]]),
        key: KeyId::from_value(u128::from_be_bytes(k)),
        rp_id_hash: rp,
    })
}

/// One credential's signature counter, in the file `ct/<the first 16 bytes of its id, hex>` (W3C WebAuthn section
/// 6.1.1: a counter per credential, so one credential's use says nothing about another's, and a verifier can hold
/// each leg of an approval to its own counter). A credential made before per-credential counters has no file: its
/// first value continues from the device-wide counter it used then (`ctr`), so it never goes back below a value a
/// server stored. A new credential's file is written with 0 when it is made ([`new_counter`]).
pub struct Counter<'c, C> {
    client: &'c mut C,
    id: &'c [u8; CRED_ID_LEN],
}

impl<'c, C: FilesystemClient> Counter<'c, C> {
    /// The counter of the credential with this id.
    pub fn of(client: &'c mut C, id: &'c [u8; CRED_ID_LEN]) -> Self {
        Counter { client, id }
    }
}

fn read_u32<C: FilesystemClient>(c: &mut C, p: PathBuf) -> Result<Option<u32>, CounterError> {
    match tcall!(c.read_file(Location::Internal, p)).ok().map(|r| r.data) {
        None => Ok(None),
        Some(m) if m.len() == 4 => Ok(Some(u32::from_be_bytes([m[0], m[1], m[2], m[3]]))),
        Some(_) => Err(CounterError::Store),
    }
}

impl<C: FilesystemClient> CounterStore for Counter<'_, C> {
    fn load(&mut self) -> Result<u32, CounterError> {
        let p = path_in("ct/", self.id).map_err(|_| CounterError::Store)?;
        match read_u32(self.client, p)? {
            Some(v) => Ok(v),
            None => Ok(read_u32(self.client, PathBuf::try_from("ctr").map_err(|_| CounterError::Store)?)?.unwrap_or(0)),
        }
    }
    fn store(&mut self, v: u32) -> Result<(), CounterError> {
        let p = path_in("ct/", self.id).map_err(|_| CounterError::Store)?;
        let m = Message::try_from(&v.to_be_bytes()[..]).map_err(|_| CounterError::Store)?;
        tcall!(self.client.write_file(Location::Internal, p, m, None)).map(|_| ()).map_err(|_| CounterError::Store)
    }
}

/// Starts a new credential's counter at 0 (before the credential is used).
pub fn new_counter<C: FilesystemClient>(c: &mut C, id: &[u8; CRED_ID_LEN]) -> Result<(), ()> {
    Counter::of(c, id).store(0).map_err(|_| ())
}

/// The number of signatures this device has made (the idle screen); never used in a signature. It also stands as
/// the device-wide counter of earlier firmware, which every credential's own counter started above.
pub fn counter_value<C: FilesystemClient>(c: &mut C) -> u32 {
    PathBuf::try_from("ctr").ok().and_then(|p| read_u32(c, p).ok().flatten()).unwrap_or(0)
}

/// Adds `n` signatures to the count the idle screen shows (best effort: a count that cannot be written changes
/// nothing about what was signed). It only goes up, so it stays above every value a credential of earlier firmware
/// used.
pub fn count_signatures<C: FilesystemClient>(c: &mut C, n: u32) {
    let v = counter_value(c).saturating_add(n);
    let _ = write(c, "ctr", &v.to_be_bytes());
}

/// The PIN's SHA-256, if one is set.
pub fn pin_hash<C: FilesystemClient>(c: &mut C) -> Option<[u8; 32]> {
    let m = read(c, "pin.h")?;
    let mut h = [0u8; 32];
    if m.len() != 32 {
        return None;
    }
    h.copy_from_slice(&m);
    Some(h)
}

/// Sets the PIN's hash and gives it all its tries.
pub fn set_pin<C: FilesystemClient>(c: &mut C, hash: &[u8; 32]) -> Result<(), ()> {
    write(c, "pin.t", &[pin::MAX_RETRIES])?;
    write(c, "pin.h", hash)
}

/// Tries left (0 when blocked or unreadable).
pub fn pin_retries<C: FilesystemClient>(c: &mut C) -> u8 {
    match read(c, "pin.t") {
        Some(m) if m.len() == 1 => m[0],
        _ => 0,
    }
}

/// The PIN retry counter for `purser_key_core::pin::verify`: read once, written through.
pub struct PinTries<'c, C> {
    client: &'c mut C,
    left: u8,
}

impl<'c, C: FilesystemClient> PinTries<'c, C> {
    /// The counter as stored now.
    pub fn open(client: &'c mut C) -> Self {
        let left = pin_retries(client);
        PinTries { client, left }
    }
}

impl<C: FilesystemClient> pin::CounterStore for PinTries<'_, C> {
    fn load(&self) -> u8 {
        self.left
    }
    fn store(&mut self, left: u8) -> Result<(), pin::StoreError> {
        write(self.client, "pin.t", &[left]).map_err(|_| pin::StoreError)?;
        self.left = left;
        Ok(())
    }
}
