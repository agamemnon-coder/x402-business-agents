//! What the app keeps in the Trussed filesystem (internal location): one record per credential (its class,
//! algorithm, RP ID hash and the Trussed id of its key, never key material), the signature counter, and the PIN's
//! hash and retry counter. On the product the PIN and the counter move to the secure element (hardware/purser-key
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
    let mut l = Line::<40>::new();
    let _ = l.write_str("cr/");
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

/// The signature counter in the file `ctr`.
pub struct Counter<'c, C>(pub &'c mut C);

impl<C: FilesystemClient> CounterStore for Counter<'_, C> {
    fn load(&mut self) -> Result<u32, CounterError> {
        match read(self.0, "ctr") {
            None => Ok(0),
            Some(m) if m.len() == 4 => Ok(u32::from_be_bytes([m[0], m[1], m[2], m[3]])),
            Some(_) => Err(CounterError::Store),
        }
    }
    fn store(&mut self, v: u32) -> Result<(), CounterError> {
        write(self.0, "ctr", &v.to_be_bytes()).map_err(|_| CounterError::Store)
    }
}

/// The current counter value (for the idle screen).
pub fn counter_value<C: FilesystemClient>(c: &mut C) -> u32 {
    Counter(c).load().unwrap_or(0)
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
